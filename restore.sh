#!/bin/bash
# RVC翻唱工具 - 一键安装向导
#
# 使用方法（跟着做就行）：
#   1. 安装 Termux
#   2. 打开 Termux 一次，等它初始化完成（出现绿色的提示）
#   3. 运行: termux-setup-storage
#      在弹出的系统弹窗中点击【允许】
#   4. 把 rvc-termux-backup-xxx.tar.gz 和本文件 放到手机【下载】文件夹
#      （有多个备份包时会列出全部，输入编号选择；直接回车用最后一个）
#   5. 运行: bash /sdcard/Download/restore.sh
#   6. 等它自动装完，关掉窗口重新打开 Termux 就能用了

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

echo "=========================================="
echo "  RVC翻唱工具 - 安装向导"
echo "=========================================="
echo ""

# 1. 检查存储权限
if [ ! -d "$HOME/storage/downloads" ]; then
    echo -e "${YELLOW}第一步：授权手机存储访问${NC}"
    echo "请运行: termux-setup-storage"
    echo "然后在弹出的系统弹窗中点击【允许】"
    echo "完成后重新运行: bash /sdcard/Download/restore.sh"
    exit 1
fi

# 2. 查找备份包
echo -e "${GREEN}[1/4] 查找备份包...${NC}"
BACKUPS=()
for f in "$HOME"/storage/shared/Download/rvc-termux-backup-*.tar.gz; do
    [ -f "$f" ] && BACKUPS+=("$f")
done

if [ ${#BACKUPS[@]} -eq 0 ]; then
    echo -e "${RED}错误: 在【下载】文件夹没有找到备份包${NC}"
    echo "请把 rvc-termux-backup-xxx.tar.gz 放到手机【下载】文件夹后重新运行"
    echo "运行: bash /sdcard/Download/restore.sh"
    exit 1
fi

if [ ${#BACKUPS[@]} -eq 1 ]; then
    BACKUP="${BACKUPS[0]}"
    echo "  找到备份包: $(basename "$BACKUP")"
else
    echo "  在【下载】文件夹找到 ${#BACKUPS[@]} 个备份包，请选择要恢复的那个："
    echo ""
    i=1
    for f in "${BACKUPS[@]}"; do
        size="$(du -h "$f" 2>/dev/null)" || size=""
        size="${size%%[[:space:]]*}"
        if [ -n "$size" ]; then
            printf "    %d) %s  (%s)\n" "$i" "$(basename "$f")" "$size"
        else
            printf "    %d) %s\n" "$i" "$(basename "$f")"
        fi
        i=$((i + 1))
    done
    echo ""
    while true; do
        printf "  请输入编号 [1-%d]，直接回车用最后一个: " "${#BACKUPS[@]}"
        if read -r choice; then
            :
        else
            choice=""
            echo ""
        fi
        choice="${choice//[[:space:]]/}"
        if [ -z "$choice" ]; then
            choice="${#BACKUPS[@]}"
            echo "  未输入编号，使用最后一个"
        fi
        case "$choice" in
            *[!0-9]*)
                echo "  请输入数字（1-${#BACKUPS[@]}）"
                continue
                ;;
        esac
        if [ "${#choice}" -gt 4 ]; then
            echo "  编号超出范围，请输入 1-${#BACKUPS[@]}"
            continue
        fi
        if [ "$choice" -ge 1 ] && [ "$choice" -le "${#BACKUPS[@]}" ]; then
            BACKUP="${BACKUPS[$((choice - 1))]}"
            break
        fi
        echo "  编号超出范围，请输入 1-${#BACKUPS[@]}"
    done
    echo "  已选择: $(basename "$BACKUP")"
fi
echo ""

# 3. 恢复环境
echo -e "${GREEN}[2/4] 正在恢复环境（约几分钟，请耐心等待，不要关窗口）...${NC}"
cd /data/data/com.termux/files
tar -xzf "$BACKUP"

# 验证恢复结果（兼容新旧版proot-distro目录）
UBUNTU_OK=""
for d in \
    "/data/data/com.termux/files/usr/var/lib/proot-distro/containers/ubuntu/rootfs" \
    "/data/data/com.termux/files/usr/var/lib/proot-distro/installed-rootfs/ubuntu"; do
    if [ -d "$d" ]; then
        UBUNTU_OK="$d"
        break
    fi
done
if [ -z "$UBUNTU_OK" ]; then
    echo -e "${RED}错误: 环境恢复不完整（缺少Ubuntu系统）${NC}"
    echo "可能是备份包损坏或下载不完整，请重新下载备份包后重试"
    exit 1
fi
if [ ! -f "$UBUNTU_OK/root/rvc-app/server.py" ]; then
    echo -e "${RED}错误: 环境恢复不完整（缺少应用代码）${NC}"
    echo "可能是备份包损坏或下载不完整，请重新下载备份包后重试"
    exit 1
fi
echo "  ✓ 环境恢复完成"
echo ""

# 4. 配置启动方式（打开 Termux 询问是否启动；Y = 前台运行并自动打开浏览器）
echo -e "${GREEN}[3/4] 配置启动方式...${NC}"

RVC_BASHRC="$HOME/.bashrc"
RVC_LAUNCHER="$HOME/rvc.sh"
touch "$RVC_BASHRC"

# 清理旧版启动段（后台自动启动 / 早年 Y/N 段），避免重复执行
sed -i '/^# ===== RVC翻唱工具 自动启动 =====$/,/^unset RVC_UBUNTU_ROOTFS/d' "$RVC_BASHRC"
sed -i '/^# --- RVC 8080 ---$/,/^# -\{1,\}$/d' "$RVC_BASHRC"
sed -i '/^# ===== RVC 启动 BEGIN =====$/,/^# ===== RVC 启动 END =====$/d' "$RVC_BASHRC"

# 生成前台启动器（端口通了自动打开浏览器；Ctrl+C 停止）
cat > "$RVC_LAUNCHER" << 'RVC_LAUNCHER_EOF'
#!/data/data/com.termux/files/usr/bin/bash
# 前台启动 RVC（实时显示日志），端口一通自动打开浏览器
U=http://127.0.0.1:8080
P=8080
ready(){ (exec 3<>/dev/tcp/127.0.0.1/$P) 2>/dev/null; }

if ready; then
  echo "[RVC] 服务已在运行，直接打开 http://127.0.0.1:8080"
  termux-open-url "$U"
  exit 0
fi

# 守候进程：只负责等端口，起来了就开浏览器（输出丢弃，不干扰前台日志）
(
  for i in $(seq 300); do
    if (exec 3<>/dev/tcp/127.0.0.1/$P) 2>/dev/null; then
      termux-open-url "$U"
      exit 0
    fi
    sleep 1
  done
) >/dev/null 2>&1 &

echo "[RVC] 启动中…端口就绪后会自动打开浏览器（Ctrl+C 停止）"
exec proot-distro login ubuntu -- bash -c 'unset ANDROID_ROOT ANDROID_DATA ANDROID_STORAGE ANDROID_ART_ROOT ANDROID_DEXPREOPT_ROOT ANDROID_TZDATA_ROOT 2>/dev/null; cd /root/rvc-app && exec python3 server.py --host 0.0.0.0 --port 8080'
RVC_LAUNCHER_EOF
chmod +x "$RVC_LAUNCHER"

# 写入 .bashrc 启动询问段（BEGIN/END 标记，重跑可替换）
cat >> "$RVC_BASHRC" << 'RVC_BASHRC_EOF'

# ===== RVC 启动 BEGIN =====
alias rvc='bash ~/rvc.sh'
if [ -z "$RVC_ASKED" ] && [ -n "$PS1" ] && [ ! -f ~/.rvc-noauto ]; then
  export RVC_ASKED=1
  printf '\n打开 RVC 网页 8080 ?  Y = 启动服务并跳转 / N 或回车 = 暂不启动：'
  read -t 8 -r a
  case "$a" in
    Y|y) bash ~/rvc.sh ;;
    *)   echo "已跳过 — 想开请输入 rvc" ;;
  esac
fi
# ===== RVC 启动 END =====
RVC_BASHRC_EOF

echo "  ✓ 启动方式已配置（打开 Termux 会询问 Y/N）"
echo ""

# 5. 完成
echo -e "${GREEN}[4/4] 完成！${NC}"
echo ""
echo "=========================================="
echo -e "${GREEN}安装完成！${NC}"
echo "=========================================="
echo ""
echo "使用方法:"
echo "  1. 关闭本窗口（输入 exit 回车，或点右上角X）"
echo "  2. 重新打开 Termux，会询问是否启动 RVC："
echo "     输入 Y 回车 = 前台启动，端口就绪后自动打开浏览器"
echo "     输入 N 或直接回车 = 暂不启动，之后输入 rvc 可随时启动"
echo "  3. 停止服务：在 Termux 里按 Ctrl+C"
echo ""
echo "注意事项:"
echo "  - 使用过程中请保持 Termux 窗口打开，不要清理后台"
echo "  - 手机连上 WiFi 后，电脑/平板可访问同一页面"
echo "    （本机: http://localhost:8080，其他设备: http://手机IP:8080）"
echo ""
