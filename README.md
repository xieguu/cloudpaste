# CloudPaste

自托管网盘和分享工具。支持 Markdown 编辑、文本与文件分享、多格式预览、多存储管理和 WebDAV 挂载。

可连接 S3 兼容存储、WebDAV、OneDrive、Google Drive、Telegram、Hugging Face 和 GitHub。各存储的读写能力取决于服务和授权。

## 部署到 Cloudflare

1. [新建空仓库](https://github.com/new)，解压源码。在 Windows 上双击 `CloudPaste-Update.bat`，选择 1，输入新仓库地址。请确认 GitHub 首页直接显示 `frontend`、`backend` 和 `.github`。
2. 双击本地的 `setup.html`，按提示添加四项 GitHub Secrets。保存好生成的密钥和初始密码。
3. 在新仓库打开 **Actions → CloudPaste → Run workflow**，使用默认分支运行。成功后从 **Summary** 打开网站，用 `admin` 登录。

首次发布会自动新建 D1 数据库，并将前端和 API 发布到同一个 Worker。登录后进入「存储管理」添加文件存储，再进入「挂载管理」设置网盘目录。仅上传代码时默认执行构建与测试。

[部署和更新](docs/deploy.md) · [API](docs/api.md) · [文件直传](docs/s3.md) · [来源](NOTICE) · [许可证](LICENSE)
