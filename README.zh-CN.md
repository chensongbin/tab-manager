# Tab Manager

在 Chrome 新标签页搜索当前标签和已保存链接、清理重复页，并重新打开 Workspaces。

[English](README.md)

## 安装

1. 从 [GitHub Releases](https://github.com/chensongbin/tab-manager/releases/latest) 下载扩展 ZIP 并解压。
2. 在桌面 Chrome 打开 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的目录。
4. 打开新标签页。

升级时将新版本解压覆盖到原目录，再在扩展卡片上点「重新加载」。Chrome 通过目录路径识别当前这个未打包扩展及其保存的数据。

## 功能

- **搜标签。** 按标题或 URL 搜索跨窗口打开的标签和 Workspace 已存链接，用方向键和回车跳转。
- **清理重复页。** 按站点查看标签和清理额外副本。去重保护固定标签、播放页、Workspace 打开的标签和 Chrome 原生组中的标签。
- **保存一组链接。** 将标签保存到 Workspace，在当前窗口或独立窗口重新打开。关闭 Workspace 后，已保存的列表可以继续使用。
- **快速返回首页。** 将扩展固定到 Chrome 工具栏，或在 `chrome://extensions/shortcuts` 为 **Back to Tab Manager** 设置快捷键。

## 数据与权限

Workspace 保存列表使用 `chrome.storage.local`。运行绑定和未完成操作使用 `chrome.storage.session`，Chrome 重启后会清空。首页使用扩展内的资源和 Chrome 本地网站图标缓存。 [完整权限说明](README.md#privacy-and-permissions)

## 从源码构建

使用 Node.js 24 和 npm，依次运行 `npm ci` 和 `npm run build`，然后在 Chrome 加载 `dist/`。

测试、页面评审和发布步骤见[贡献指南](CONTRIBUTING.md)。第三方许可见[致谢](README.md#credits)。
