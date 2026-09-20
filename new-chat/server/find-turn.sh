#!/usr/bin/env bash
# 找出这台机器上的 coturn 配置与凭据
#
# 用法（在**服务器**上跑）：
#   bash find-turn.sh
#
# 为什么需要它：coturn 的安装方式五花八门（apt / 源码编译 / Docker / 宝塔），
# 配置文件的位置和参数名都不一样。手工一个个试很费劲，这里一次性列全。
#
# 只读，不改任何东西。

set -u

hr() { printf '\n\033[1m%s\033[0m\n' "$1"; }

hr "① coturn 进程"
if ps -eo pid,user,args 2>/dev/null | grep -i '[t]urnserver\|[c]oturn' | head -5 | grep -q .; then
  ps -eo pid,user,args 2>/dev/null | grep -i '[t]urnserver\|[c]oturn' | head -5
  echo
  echo "  提示：上面命令行里如果有 -c /path/to/xxx.conf，那就是它的配置文件。"
else
  echo "  ✗ 没找到 coturn 进程。"
  echo "    可能它没在跑（systemctl status coturn 看看），"
  echo "    或者 TURN 是跑在**另一台机器**上（那就去那台上跑这个脚本）。"
fi

hr "② 候选配置文件"
FOUND=""
for f in /etc/turnserver.conf /usr/local/etc/turnserver.conf /etc/coturn/turnserver.conf; do
  if [ -f "$f" ]; then echo "  ✓ $f"; FOUND="$FOUND $f"; fi
done
# 再全盘找一遍（可能装在奇怪的位置）
EXTRA=$(find / -maxdepth 6 -name 'turnserver*.conf' -o -maxdepth 6 -name 'coturn*.conf' 2>/dev/null | head -10)
for f in $EXTRA; do
  case " $FOUND " in *" $f "*) ;; *) echo "  ✓ $f（全盘搜索找到）"; FOUND="$FOUND $f";; esac
done
[ -z "$FOUND" ] && echo "  ✗ 没找到任何 coturn 配置文件"

hr "③ 凭据与关键设置"
for f in $FOUND; do
  echo "  ── $f ──"
  # user= / static-auth-secret / use-auth-secret / realm 是四个关键项
  if grep -nE '^[[:space:]]*(user|static-auth-secret|use-auth-secret|realm|no-auth)[[:space:]]*=' "$f" 2>/dev/null; then
    :
  else
    echo "     （这个文件里没有 user= / secret / realm 这些行）"
  fi
done

hr "④ Docker 情况"
if command -v docker >/dev/null 2>&1; then
  if docker ps --format '{{.Names}}\t{{.Image}}' 2>/dev/null | grep -i 'turn\|coturn' | grep -q .; then
    docker ps --format '{{.Names}}\t{{.Image}}' 2>/dev/null | grep -i 'turn\|coturn'
    echo
    echo "  容器里的配置和凭据："
    for c in $(docker ps --format '{{.Names}}' 2>/dev/null | grep -i 'turn\|coturn'); do
      echo "  ── $c ──"
      docker exec "$c" sh -c 'cat /etc/turnserver.conf 2>/dev/null | grep -E "^[[:space:]]*(user|static-auth-secret|use-auth-secret|realm)" || echo "     （容器里没读到 /etc/turnserver.conf）"' 2>/dev/null
    done
  else
    echo "  （没有 turn/coturn 相关容器）"
  fi
else
  echo "  （这台机器没装 docker）"
fi

hr "⑤ systemd 里的启动参数"
if command -v systemctl >/dev/null 2>&1; then
  systemctl cat coturn 2>/dev/null | grep -E 'ExecStart|EnvironmentFile' || echo "  （没有 coturn 这个 systemd 服务）"
fi

hr "下一步"
cat <<'EOF'
  把 ③ 里 user= 那一行（形如 user=用户名:密码）发给我，我直接写进配置。

  如果 ③ 里看到的是：
    static-auth-secret=xxxxx      → 你用的是「动态密钥」模式，没有固定密码。
                                    把 xxxxx 发我，我改代码让它自动生成临时凭据。
    no-auth                       → 免密模式（但我们实测这台需要认证，所以应该不是）

  如果 ③ 什么都没有 → 说明 coturn 用的是命令行参数而不是配置文件，
  请看 ① 和 ⑤ 的输出，把完整命令行发我。
EOF
