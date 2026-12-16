# 部署和更新

## 第一次发布

使用 [Git for Windows](https://git-scm.com/download/win) 或普通 Git 推送解压后的文件。新仓库建议选 Private，留空或仅初始化 README。使用原项目的代码时保留 LICENSE、NOTICE 和修改说明。项目不包含旧仓库的 Git 历史、远程地址或用户数据。

在 [Cloudflare](https://dash.cloudflare.com/) 的 Workers & Pages 确认已开通 workers.dev 子域名。在 GitHub 新仓库的 **Settings → Secrets and variables → Actions** 下，点 **New repository secret**，逐项保存以下值。本机双击仓库根目录的 `setup.html` 可以直接打开对应的设置页、生成后两项。请将它们单独备份到密码管理器。

| Secret | 取值 |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 控制台按 Ctrl + K，搜索 Copy account ID。使用目标账号的 ID，勿填 Zone ID |
| `CLOUDFLARE_API_TOKEN` | 在 [API Tokens](https://dash.cloudflare.com/profile/api-tokens) 创建 Edit Cloudflare Workers 令牌，仅授权目标账号。确认有 Workers Scripts 和 D1 编辑权限，能发布 Worker、静态资源、定时任务和 Workflows |
| `ENCRYPTION_SECRET` | 固定的随机加密密钥，至少 32 个字符。用于保护存储配置，更新时必须沿用 |
| `INITIAL_ADMIN_PASSWORD` | 独立的管理员初始密码，至少 12 个字符。首次建库后登录并改密，即可从 GitHub 移除此项。以后更新不会重置管理员 |

**Actions → CloudPaste → Run workflow** 选默认分支。运行结束后从 **Summary** 打开登录页。账户名为 `admin`。Worker、数据库、后台作业使用仓库数字 ID 命名。工作流自动找回同名 D1，初始化空库，不删除旧数据。它会核对数据库的仓库标识和加密密钥指纹，避免误用其他项目的数据库。旧站的数据库、云盘授权与自定义域名不会自动迁移。

- 新建文本可以使用 D1。要上传文件，请在「存储管理」添加并测试一个可写的存储，设为默认。使用网盘时在「挂载管理」绑定目录。WebDAV 地址为网站地址加 `/dav/`，需配置对应访问凭据与权限。
- Cloudflare 和各存储都有各自的额度及费用。请先核对套餐、域名和存储权限。此流程不需要另外创建 Pages 站点。
- 凭据只填入仓库 Secrets 或受信任的本机配置。不要写入源码、提交说明、截图或问题报告。请限制对部署分支的写权限。

## 更新

运行 `CloudPaste-Update.bat` 选择 1 先核对再上传，选择 2 下载，选择 3 查看本地状态。已有仓库使用当前分支和 origin，脚本不会强推。部署默认需手动运行一次工作流。若希望后续每次推送 main 都自动发布，在 Actions 的 **Variables** 下创建仓库变量 `AUTO_DEPLOY`，值填 `true`。删除该变量即可关闭自动发布。

- 只看到 ZIP 或一个外层文件夹时，GitHub 读不到工作流。请进入含有本项目 README 的文件夹后上传目录内容。
- 提示 `Could not resolve host: github.com` 时先切换网络或排查 DNS。可以从任意目录运行 `git ls-remote https://github.com/git/git.git HEAD` 验证 Git 连通性，正常会返回提交号和 HEAD。连接失败时更换仓库名或密码无法修复 DNS。
- 工作流没有 Run workflow 按钮时，请检查 Actions 已启用、当前账号有写权限，且默认分支上存在 `.github/workflows/cloudpaste.yml`。
- 出现 403 时核对令牌所属账号和资源权限。若页面已经发布但在线检查失败，请访问 `/api/health` 并查看 Worker 日志。更新时如果更换过加密密钥，请恢复原值。

## 本地运行

可选的 Docker Compose 使用本机 SQLite，数据与线上 D1 分开。安装 Node.js 24 和 Docker Compose 后，在项目根目录运行以下命令。

```sh
node scripts/setup.mjs
docker compose up -d --build
```

浏览器打开 [管理页](http://127.0.0.1:8080/admin/login)，使用 `admin` 和根目录 `.env` 中的初始密码。请同时备份 `.env` 和 `sql_data/`。

## 在本机复现部署前检查

在项目根目录执行。使用 Node.js 24、npm、Python 3 和 Git。测试在本机临时 D1 里创建数据，使用本机端口 18187 和 19381，不需要 Cloudflare 凭据。

```sh
cd frontend
npm ci
npm run lint
npm run build
cd ../backend
npm ci --include=optional
npm test
node --import tsx ../scripts/deploy.mjs --check
cd ..
python3 scripts/test_update.py
```

[Cloudflare 令牌和 GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) · [GitHub Secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) · [原版功能文档](https://doc.cloudpaste.qzz.io/)
