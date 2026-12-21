# moegirl-api

用 [wiki-saikou](https://github.com/moegirlwiki/wiki-saikou) 访问萌娘百科的独立 Agent Skill。支持查询源码和分类、预览 Wikitext、检查红链、比较修订差异、增量缓存单个分类，以及新建条目、修改页面和上传图片。

## 安装

需要 Node.js 22 或更高版本。在 PowerShell 或 Bash 中执行以下命令。

```sh
git clone https://github.com/popipp1/moegirl-api.git ~/.agents/skills/moegirl-api
cd ~/.agents/skills/moegirl-api
npm ci --ignore-scripts
node scripts/api.mjs --help
npm test
```

配置环境变量 `MOEGIRLPEDIA_USERNAME`（用户名@机器人名）和 `MOEGIRLPEDIA_BOT_PASSWORD`（机器人密码），按所需操作授予权限。请勿把密码写入仓库。运行 `node scripts/api.mjs whoami` 核对登录身份和权限。

Windows 会在进程变量缺失时读取当前用户环境变量，用 DPAPI 加密保存会话，最多复用 12 小时。运行 `node scripts/api.mjs clear-session` 清除本地缓存。其他系统使用进程环境变量和内存会话。

## 使用

```sh
node scripts/api.mjs get --title "高松灯"
node scripts/api.mjs preview --title "目标页名" --file "草稿.wiki"
node scripts/api.mjs links --title "目标页名" --file "草稿.wiki"
```

预览、红链检查和差异比较会把草稿发送到萌娘百科。写入默认只预检，用户明确授权后才加 `--publish`。修改页面需传入起草前取得的修订号。完整命令和冲突处理见 [SKILL.md](SKILL.md)。

与 [bang-dream-entry](https://github.com/popipp1/bang-dream-entry) 搭配时，将两个仓库安装到同一父目录，保留各自的仓库名。
