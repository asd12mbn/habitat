/**
 * 拉取「语音转文字」的本地运行资产。
 *
 * 背景：转文字最初用浏览器内置的 Web Speech API —— Chrome 会把录音送到
 * Google 的服务器，国内必须挂 VPN 才能用。现改为 **浏览器本地推理**（Whisper WASM）：
 * 模型文件由本服务器自己托管，语音不出本机、不经过任何第三方。
 *
 * 这个脚本做两件事（全部走国内镜像，不需要 VPN）：
 *   1. 运行时：transformers.js + onnxruntime-web 的 wasm，从 npmmirror 拉；
 *   2. 模型：Xenova/whisper-base（量化版，约 60MB）从 hf-mirror 拉。
 *
 * 运行资产分两处：
 *   · 模型（public/models/whisper-base）—— 服务端识别（src/stt.js）使用，
 *     已直接入库，重装无需重跑本脚本；
 *   · OpenCC 繁简字典（public/vendor/opencc-t2cn.js）—— 浏览器端转简体用。
 * 浏览器端不再加载任何模型（转写已改在服务端进行）。
 *
 * 用法：npm run models:pull
 * 可配置：MODELS_ENDPOINT=https://hf-mirror.com（默认）node pull-models.js
 */

const fs = require("fs");
const path = require("path");

const VENDOR_DIR = path.join(__dirname, "public", "vendor");
const MODEL_DIR = path.join(__dirname, "public", "models", "whisper-base");
const MODELS_ENDPOINT = (process.env.MODELS_ENDPOINT || "https://hf-mirror.com").replace(/\/$/, "");

const NPM_BASE = "https://registry.npmmirror.com";
const VENDOR_FILES = [
  { url: `${NPM_BASE}/opencc-js/1.4.2/files/dist/umd/t2cn.js`, out: "opencc-t2cn.js" },
];

/* whisper-base 量化版：中文效果与体积的折中（tiny 中文偏弱，small 要 250MB+）。
   想提升精度：把下面 MODEL_FILES 里的 base 换成 small、目录名同步改即可。 */
const MODEL_FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];

async function download(url, outPath, label) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
    console.log(`  ✓ 已存在，跳过  ${label}`);
    return;
  }
  process.stdout.write(`  … 下载中      ${label}\r`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}  ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100) throw new Error(`响应过小（${buf.length}B），像是错误页：${url}`);
  fs.writeFileSync(outPath, buf);
  process.stdout.write(`  ✓ ${(buf.length / 1024 / 1024).toFixed(1)} MB    ${label}\n`);
}

(async () => {
  console.log("═══ 语音转文字 · 本地运行资产拉取（全部国内镜像，无需 VPN）═══\n");
  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  fs.mkdirSync(MODEL_DIR, { recursive: true });

  console.log(`1. OpenCC 繁简字典（npmmirror）  →  public/vendor/`);
  for (const f of VENDOR_FILES) {
    await download(f.url, path.join(VENDOR_DIR, f.out), f.out);
  }

  console.log(`\n2. 模型（${MODELS_ENDPOINT}）  →  public/models/whisper-base/`);
  for (const file of MODEL_FILES) {
    await download(`${MODELS_ENDPOINT}/Xenova/whisper-base/resolve/main/${file}`, path.join(MODEL_DIR, file), file);
  }

  const total = [...MODEL_FILES.map((f) => path.join(MODEL_DIR, f)), path.join(VENDOR_DIR, "opencc-t2cn.js")]
    .reduce((n, p) => n + fs.statSync(p).size, 0);
  console.log(`\n完成：共 ${(total / 1024 / 1024).toFixed(0)} MB。刷新页面即可使用本地转文字。`);
})().catch((error) => {
  console.error(`\n拉取失败：${error.message}`);
  console.error("可换镜像重试：MODELS_ENDPOINT=https://hf-mirror.com node pull-models.js");
  process.exit(1);
});
