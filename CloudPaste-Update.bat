@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "CPBASH="
for /f "delims=" %%G in ('git --exec-path 2^>nul') do if exist "%%G\..\..\..\bin\bash.exe" set "CPBASH=%%G\..\..\..\bin\bash.exe"
if not defined CPBASH if exist "%ProgramFiles%\Git\bin\bash.exe" set "CPBASH=%ProgramFiles%\Git\bin\bash.exe"
if not defined CPBASH if exist "%LocalAppData%\Programs\Git\bin\bash.exe" set "CPBASH=%LocalAppData%\Programs\Git\bin\bash.exe"
if not defined CPBASH (
  echo 请先安装 Git for Windows，然后重新运行此文件。
  echo https://git-scm.com/download/win
  popd
  pause
  exit /b 1
)
(
  "%CPBASH%" --noprofile --norc -c "export PATH=/usr/bin:/mingw64/bin:/mingw32/bin:$PATH; source <(sed '1,/^# CP_SCRIPT/d;s/\r$//' \"$0\")" "./%~nx0"
  if errorlevel 1 (
    echo 操作未完成。请根据上方提示处理后重试。
    popd
    pause
    exit /b 1
  )
  popd
  pause
  exit /b 0
)
# CP_SCRIPT
# Git for Windows supplies Bash, sed and Git. Keep this file at the repository root.
set -euo pipefail
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_COMMON_DIR GIT_TRACE GIT_TRACE_CURL GIT_CURL_VERBOSE
export GIT_PAGER=cat
fail() { printf '\n%s\n' "$*" >&2; exit 1; }
ask() { printf '%s' "$1"; IFS= read -r reply || exit 1; reply=${reply%$'\r'}; }
confirm() { ask "$1 [y/N] "; [[ $reply == [yY] ]] || { echo '已取消。'; exit 0; }; }
project() { grep -Eq '"name"[[:space:]]*:[[:space:]]*"cloudpaste-api"'; }
[[ -f backend/package.json && -f frontend/package.json && -f .github/workflows/cloudpaste.yml && -f .gitignore ]] && project <backend/package.json ||
  fail '请完整解压源码包，在包含 frontend、backend 和 .github 的目录运行此文件。'
if [[ ! -e .git ]] && git rev-parse --git-dir >/dev/null 2>&1; then
  fail '项目位于另一个 Git 仓库内，请先移到独立文件夹。'
fi
echo 'CloudPaste  ·  仓库同步'
echo '  1  上传本地全部改动到 GitHub'
echo '  2  从 GitHub 下载更新'
echo '  3  查看本地状态'
echo '  0  退出'
ask '请选择 > '; action=$reply
case "$action" in
  1|2) ;;
  3) if [[ -e .git ]]; then git -c core.quotePath=false status -sb -uall; else echo '尚未初始化，首次上传请选择 1。'; fi; exit 0 ;;
  0|'') exit 0 ;;
  *) fail '请输入 0、1、2 或 3。' ;;
esac

# Use the existing branch and remote. A ZIP has neither.
branch=main
replace_bundle=no
remote=''
if [[ -e .git ]]; then
  [[ -z "$(git rev-parse --show-prefix)" && "$(git rev-parse --is-inside-work-tree)" == true ]] || fail '请从仓库根目录运行。'
  branch=$(git symbolic-ref --short HEAD) || fail '请先切换到本地分支。'
  [[ -z "$(git ls-files -u)" ]] || fail '请先解决合并冲突。'
  for state in MERGE_HEAD REVERT_HEAD CHERRY_PICK_HEAD rebase-merge rebase-apply sequencer; do
    [[ ! -e "$(git rev-parse --git-path "$state")" ]] || fail '请先完成未结束的 Git 操作。'
  done
  remote=$(git remote get-url --all origin 2>/dev/null || true)
  if [[ -n "$remote" ]]; then
    [[ "$remote" != *$'\n'* && "$remote" == "$(git remote get-url --push --all origin)" ]] ||
      fail 'origin 有多个地址或读写地址不同，请先检查远端设置。'
    [[ "$(git config --bool --get remote.origin.mirror || true)" != true ]] || fail '不支持镜像推送。'
    if [[ $remote == *.bundle && -f $remote ]]; then
      echo '当前 origin 指向本地 Bundle，首次同步需要绑定 GitHub 仓库。'
      replace_bundle=yes
      remote=''
    fi
  fi
fi
if [[ -z $remote ]]; then
  echo '首次使用请先在 GitHub 建好目标仓库，输入 用户名/仓库名 或 GitHub 地址。'
  ask '新仓库（用户名/仓库名）> '
  remote=$reply
  if [[ $remote =~ ^[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+$ ]]; then remote="https://github.com/${remote%.git}.git"; fi
  [[ $remote =~ ^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+$ ]] ||
    fail '地址格式无效。请不要在网址中填写密码或令牌。'
  confirm "使用 $remote ，分支 $branch ？"
  if [[ $action == 2 && ! -e .git ]]; then
    dest="../CloudPaste-$(date +%Y%m%d-%H%M%S)"
    git clone -- "$remote" "$dest"
    printf '已下载到 %s，原文件夹未改动。以后请在新目录运行 BAT。\n' "$dest"
    exit 0
  fi
  git ls-remote --heads "$remote" >/dev/null || fail '未连接到新仓库。若提示 Could not resolve host，请检查 DNS 或换网络。仓库地址尚未保存。'
  [[ -e .git ]] || git init -q -b main
  if [[ $replace_bundle == yes ]]; then git remote set-url origin "$remote"
  else git remote add origin "$remote"; fi
fi
if [[ ! $remote =~ ^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+$ && ! -d $remote ]]; then
  fail '请检查 origin，使用无内嵌凭据的 GitHub HTTPS 或 SSH 地址。'
fi
printf '\n目标 %s\n分支 %s\n' "$remote" "$branch"
self=CloudPaste-Update.bat
standalone=no
if [[ $action == 2 ]]; then
  dirty=$(git status --porcelain -uall)
  if [[ $dirty == "?? $self" ]]; then standalone=yes
  elif [[ -n $dirty ]]; then fail '本地有未提交的文件，已停止下载。请先保存或上传改动。'; fi
fi
refs=$(git ls-remote --heads origin) || fail '无法读取仓库，请检查地址、网络和本机 Git 登录。'
base=''
if printf '%s\n' "$refs" | cut -f2 | grep -Fx "refs/heads/$branch" >/dev/null; then
  git fetch --no-tags --no-recurse-submodules origin "refs/heads/$branch"
  base=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
elif [[ -n $refs ]] && ! git rev-parse -q --verify HEAD >/dev/null; then
  fail '远端已有其他分支。请选择下载到新目录或先克隆正确的分支。'
fi

if [[ $action == 2 ]]; then
  [[ -n $base ]] || fail '远端还没有这个分支。'
  git merge-base --is-ancestor HEAD "$base" || fail '无法直接快进。请先检查本地提交与远端的差异。'
  [[ "$(git rev-parse HEAD)" != "$base" ]] || { echo '本地已是最新版本。'; exit 0; }
  git -c core.quotePath=false diff --stat HEAD "$base"
  confirm '下载以上更新？'
  staged=no
  if [[ $standalone == yes ]] && git cat-file -e "$base:$self" 2>/dev/null; then
    [[ "$(git hash-object --no-filters "$self")" == "$(git rev-parse "$base:$self")" ]] ||
      fail '远端也有不同版本的 BAT。请先将本地 BAT 改名，再运行。'
    git add -- "$self"
    staged=yes
  fi
  if ! git merge --ff-only --no-overwrite-ignore "$base"; then
    if [[ $staged == yes ]]; then git restore --staged -- "$self"; fi
    fail '无法安全更新，请检查文件和提交状态。'
  fi
  echo '本地文件已更新。'
  exit 0
fi

# Connect an extracted ZIP to an existing CloudPaste project without erasing either side.
if [[ -n $base ]] && ! git rev-parse -q --verify HEAD >/dev/null; then
  [[ -z "$(git ls-files)" ]] || fail '新仓库已有暂存内容，请先处理。'
  if ! git show "$base:backend/package.json" 2>/dev/null | project; then
    [[ "$(git ls-tree -r --name-only "$base")" == "README.md" ]] || fail '目标仓库已有其他项目。请使用新空仓库，原仓库未被覆盖。'
  fi
  confirm '远端已有项目。保留本地同名文件，并从远端补齐缺少的文件？'
  git read-tree "$base"
  git ls-files --deleted -z | git checkout-index -z --stdin
  git update-ref HEAD "$base" ''
fi
if [[ -n $base ]]; then
  git merge-base --is-ancestor "$base" HEAD || fail '远端有本地未包含的提交，请先同步，未覆盖远端。'
fi
# The preview includes additions, modifications and deletions. No staging on cancel.
check_paths() {
  while IFS= read -r -d '' path; do
    case "/${path,,}" in
      */.env.example|*/.dev.vars.example) continue ;;
      */.env|*/.env.*|*/.dev.vars|*/.dev.vars.*|*/mounts.toml|*/sql_data/*|*/data/*|*.generated.sql|*.generated.json|*.generated.toml|*/.wrangler/*|*/node_modules/*|*/target/*|*.sqlite*|*.db|*.db-*|*.pem|*.key|*.pfx|*.p12)
        fail "发现可能的本机数据或密钥，已停止上传，请检查 $path" ;;
    esac
  done
}
git ls-files -co --exclude-standard -z | check_paths
changes=$(git -c core.quotePath=false status --short --untracked-files=all)
head=$(git rev-parse -q --verify HEAD || true)
if [[ -n $changes ]]; then
  if [[ -z $head ]]; then
    echo '本次上传以下内容（已忽略依赖、数据和本地密码文件）'
    git -c core.quotePath=false status --short --untracked-files=normal
    printf '共 %s 个文件。\n' "$(git ls-files -co --exclude-standard | wc -l)"
  else
    printf '\n本地文件\n%s\n' "$changes"
  fi
fi
if [[ -n $head && $head != "$base" ]]; then
  echo '已有待推送提交'
  git log -5 --oneline "${base:+$base..}HEAD"
elif [[ -z $changes ]]; then echo '没有需要上传的改动。'; exit 0; fi
confirm '提交并推送以上全部改动？'
if [[ -n $changes ]]; then
  for field in name email; do
    if [[ -z "$(git config --get "user.$field" || true)" ]]; then
      ask "请填写本仓库的 Git user.$field > "
      [[ -n $reply ]] || fail '未设置提交身份。'
      git config --local "user.$field" "$reply"
    fi
  done
  ask '提交说明（直接回车自动填写）> '
  message=${reply:-"Update CloudPaste $(date +%F)"}
  git add -A -- .
  git diff --cached --name-only --diff-filter=ACMRT -z | check_paths
  if ! git diff --cached --quiet; then git commit -q -m "$message"; fi
fi
git push --no-follow-tags --set-upstream origin "HEAD:refs/heads/$branch" || fail '推送失败。本地提交已保留，处理后重新选择上传即可。'
actual=$(git ls-remote --heads origin "refs/heads/$branch" | cut -f1)
[[ $actual == "$(git rev-parse HEAD)" ]] || fail '请检查远端分支，未能核对提交号。'
printf '更新完成，已核对远端提交 %.12s\n' "$actual"

echo '首次部署请打开新仓库的 Actions，选择 CloudPaste，点击 Run workflow。'
