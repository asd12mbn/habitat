/**
 * 服务端语音识别（Whisper 本地推理）。
 *
 * 产品决定（2026-09，用户拍板）：转文字从浏览器本地推理改为**服务器端**推理，
 * 换取客户端零下载。代价是**语音内容会经过本服务器** —— 端到端加密对语音
 * 内容不再成立（文字仍随消息加密传输）。这一点已写入交付说明。
 *
 * 引擎：@huggingface/transformers v3（onnxruntime-node 原生推理），
 * 模型就是仓库里 public/models/whisper-base 那份量化版，不联网、不经过任何第三方。
 *
 * 只接受客户端转好的 16kHz 单声道 WAV（浏览器负责解码与重采样，
 * 服务端不用引入 ffmpeg 这类重依赖）。
 */

const path = require("path");

const MODEL_ID = "whisper-base";
const MODEL_DIR = path.join(__dirname, "..", "public", "models");
const SILENCE_RMS = 0.004;

let pipelinePromise = null;

async function getPipeline() {
  if (pipelinePromise) return pipelinePromise;
  pipelinePromise = (async () => {
    const mod = await import("@huggingface/transformers");
    mod.env.allowRemoteModels = false;   // 绝不碰外网：模型只认本仓库托管的这份
    mod.env.allowLocalModels = true;
    mod.env.localModelPath = MODEL_DIR;
    return mod.pipeline("automatic-speech-recognition", MODEL_ID, { dtype: "q8" });
  })();
  try {
    return await pipelinePromise;
  } catch (error) {
    pipelinePromise = null;   // 允许下次重试
    throw error;
  }
}

/* Whisper 是 CPU 大户：单飞队列串行化，避免并发推理把服务器拖垮。
   排队的请求依次执行；排队本身没有超时（客户端有 45s 超时兜底）。 */
let queue = Promise.resolve();

function transcribe(audio) {
  const run = queue.then(async () => {
    const pipe = await getPipeline();
    const out = await pipe(audio, {
      language: "zh",
      task: "transcribe",
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    return String(out?.text || "").trim();
  });
  queue = run.catch(() => { /* 队列不被单次失败卡死 */ });
  return run;
}

/** 解析客户端发来的 16kHz 单声道 WAV（PCM16），返回 Float32 样本 */
function wavToFloat32(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("不是有效的 WAV 文件");
  }
  let offset = 12;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "data") { dataOffset = offset + 8; dataLength = Math.min(size, buf.length - dataOffset); break; }
    offset += 8 + size + (size % 2);
  }
  if (dataOffset === -1 || dataLength < 2) throw new Error("WAV 缺少 data 块");

  /* 只需要样本本身；每个样本 2 字节 = PCM16（客户端编码器固定输出这个格式） */
  const count = Math.floor(dataLength / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = buf.readInt16LE(dataOffset + i * 2) / 32768;
  return out;
}

function audioRms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (samples.length || 1));
}

/** 对外入口：WAV 字节 → 识别文本（静音返回空串） */
async function transcribeWav(buf) {
  const audio = wavToFloat32(buf);
  if (audioRms(audio) < SILENCE_RMS) return "";
  return transcribe(audio);
}

module.exports = { transcribeWav };
