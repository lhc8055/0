#!/usr/bin/env bash
# 把整个复刻工程托管到 GitHub
#   ./publish.sh                     → 交互式，按提示填仓库名/可见性
#   ./publish.sh 用户名/仓库名 public → 直接建私/公开仓库并推
# 没装 gh 也能用：脚本会把要复制粘贴的命令直接打给你。
set -euo pipefail
cd "$(dirname "$0")"

REPO_SLUG="${1:-}"
VISIBILITY="${2:-public}"

# ---------- 0. 身份 ----------
if ! git config user.name >/dev/null; then
  git config user.name "golden-hour-lan"
  git config user.email "golden-hour-lan@users.noreply.github.com"
  echo "· 已设置本地 git 身份（只作用于本仓库，不影响全局）"
fi

# ---------- 1. 初始化 ----------
if [ ! -d .git ]; then
  git init -q
  git symbolic-ref HEAD refs/heads/main
  echo "· git 仓库已初始化（分支 main）"
fi

# ---------- 2. 提交 ----------
git add -A
if git diff --cached --quiet; then
  echo "· 没有新改动需要提交"
else
  git commit -q -m "落日时刻 GOLDEN HOUR · 局域网复刻版（客户端镜像 + 自研 Node 服务端）"
  echo "· 已提交 $(git diff-tree --no-commit-id --name-only -r HEAD | wc -l) 个文件，共 $(du -sh --exclude=.git . | cut -f1)"
fi

# ---------- 3. 推上去 ----------
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  if [ -n "$REPO_SLUG" ]; then
    gh repo create "$REPO_SLUG" "--$VISIBILITY" --source=. --remote=origin --push
    OWNER_REPO="$REPO_SLUG"
  else
    gh repo create --source=. --remote=origin --push --"$VISIBILITY"
    OWNER_REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
  fi
  OWNER_REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
  # 短地址镜像仓库（仓库名 0）存在就一起推
  if git remote get-url short >/dev/null 2>&1; then
    git push short main:main
    echo "· 短地址镜像 lhc8055/0 已同步"
  fi
  echo
  echo "✅ 已推送：https://github.com/$OWNER_REPO"
  echo "   开启 Pages（自动部署 site/）："
  echo "    gh api -X POST repos/$OWNER_REPO/pages -f 'source[branch]=main' -f 'source[path]=/' 2>/dev/null || true"
  echo "    更省事：Actions 里跑一次 “Deploy static client to GitHub Pages” 工作流即可。"
  exit 0
fi

# ---------- 4. 没有 gh：给你现成命令 ----------
USER_NAME="${GITHUB_USER:-你的GitHub用户名}"
[ -n "$REPO_SLUG" ] && USER_NAME="${REPO_SLUG%%/*}" && REPO_NAME="${REPO_SLUG##*/}" || REPO_NAME="golden-hour-lan"

if git remote get-url origin >/dev/null 2>&1; then
  echo "· 已有 origin：$(git remote get-url origin)"
  echo "  直接推：git push -u origin main"
  exit 0
fi

cat <<EOF

=====================================================================
本机没装 gh CLI（或没登录），按下面 3 步就能托管，命令直接复制：
=====================================================================

① 打开 https://github.com/new
   仓库名填：${REPO_NAME}
   可见性：public（或 private，随你）
   不要勾 "Add a README"、不要勾 .gitignore —— 我们本地已经有了

② 回来执行（HTTPS 版，会让你输 Personal Access Token）：

   git remote add origin https://github.com/${USER_NAME}/${REPO_NAME}.git
   git push -u origin main

   或者 SSH 版（前提是本机已配好 SSH key）：

   git remote add origin git@github.com:${USER_NAME}/${REPO_NAME}.git
   git push -u origin main

③ 开 Pages（可选，前端静态站自动有公网地址）：
   仓库 → Settings → Pages → Source 选 "GitHub Actions"
   然后 Actions 里手动跑一次 "Deploy static client to GitHub Pages"

⚠ 提醒：Pages 只有前端静态站（单人训练能玩）。
   局域网联机必须跑 server/：任意能跑 Node 的机器 / VPS / Render / Fly 都行，
   启动命令 node server/index.mjs，端口 PORT=8090。

本地仓库已经就绪：
EOF
git log --oneline -1
echo "文件数 $(git ls-files | wc -l) · 体积 $(du -sh --exclude=.git . | cut -f1)"
