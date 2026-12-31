# 自定义领取页面

[English](theming.md) · [全部默认值](../config/site.example.json) · [网络配置](configuration.zh-CN.md)

新项目可把以下内容保存到 `config/site.json`，预览紫色主题。已有配置时只需修改对应字段，未填写的字段由服务端补齐默认值。

```json
{
  "name": "My Network",
  "title": "Get test tokens",
  "description": "Get {symbol} tokens for transactions on {network}.",
  "language": "en",
  "colorMode": "system",
  "announcement": "Testnet maintenance on Friday at 12:00 UTC.",
  "refresh": { "balanceSeconds": 60 },
  "theme": { "primary": "#6348D8" }
}
```

## 随网络切换的副标题

`language` 设为 `en` 时，省略 `description` 会沿用上面的默认模板。选用 `zh-CN` 时，省略或保留英文默认标题和副标题都会显示“测试网水龙头”和“领取 {symbol}，用于在 {network} 上进行交易。”。自定义文案、品牌名、网络名和公告按原文显示。

首次访问默认选中 `config/chains.json` 中第一条已启用的链。再次访问时，浏览器会尝试恢复上次选择的网络。切换网络后，`{symbol}` 和 `{network}` 分别显示所选链的 `token.symbol` 和 `name`。单链也建议保留这两个占位符，方便日后修改网络配置。若希望所有网络显示同一句话，直接填写不含占位符的文案即可。

使用示例链进行 Mock 预览时，从 Atlas Testnet 切换到 Orbit Testnet。无需刷新页面，副标题应从“Get TEST tokens for transactions on Atlas Testnet.”变为“Get ORB tokens for transactions on Orbit Testnet.”。

## Logo 与外部链接

将可信的静态素材放在 `public/branding/`。例如，保存 `network.png` 后，把 `logo` 和 `favicon` 都设为 `"/branding/network.png"`。每条网络也可在 `config/chains.json` 中单独指定 `logo`。文件名只用英文字母、数字、下划线和连字符，不使用子目录。支持 SVG、PNG、ICO、WebP 和 JPEG。发布 SVG 前检查脚本和外部引用。默认的 `logo.svg` 是 Dora 图标，品牌标识不在软件许可证的授权范围内。请用独立文件名新增自有或获授权的素材，设置 `logo` 和 `favicon` 指向新路径，保留默认图标供上游更新。主题色与 Logo 的原始配色相互独立。

`name` 和 `title` 最长 80 个字符，`description` 最长 240 个字符。可在 `links` 中设置 `website`、`documentation`、`github` 和 `discord` 的公开 HTTPS 地址。不需要的链接可以省略或留空。

## 主题与开关

| 字段 | 默认值 | 用途 |
| --- | --- | --- |
| `theme.primary` | `#FF6600` | 主按钮和强调色 |
| `theme.background` | `#F7F7F9` | 页面背景 |
| `theme.surface` | `#FFFFFF` | 卡片背景 |
| `theme.text` | `#21212C` | 正文 |
| `theme.border` | `#E4E4EA` | 边框和分隔线 |
| `theme.success`、`theme.error` | `#087854`、`#BE123C` | 领取结果反馈 |
| `theme.radius` | `20` | 圆角半径，单位为像素，填 0 到 40 的整数 |
| `features.showBalance`、`features.showFaucetAddress`、`features.showFooter` | `true` | 分别控制余额、发币地址与页脚显示 |
| `language` | `en` | `en` 为英语，`zh-CN` 为简体中文 |
| `colorMode` | `light` | 可选 `light`、`dark` 或跟随系统的 `system`。深色模式保留主色和圆角，使用预设的深色背景、文字、边框和状态色 |
| `announcement` | `""` | 在表单上方显示纯文本公告，最长 300 字符。留空隐藏。公告本身不暂停发币 |
| `refresh.balanceSeconds` | `60` | 页面可见时刷新网络状态和余额的间隔，填 15 到 600 的整数秒 |
| `features.showClaimCountdown` | `true` | 服务器提供下一次可领取或重试时间时显示倒计时。隐藏此项不改变服务端限额 |
| `features.rememberNetwork` | `true` | 用本机浏览器的 `localStorage` 记录上次选择的网络 ID。关闭后重载页面会选中第一条已启用的链 |
| `features.turnstile` | `true` | Mock 跳过验证。[真实部署](deployment.zh-CN.md)时设置 `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` 和 `TURNSTILE_HOSTNAMES`。不要将密钥写入 JSON |

颜色采用六位十六进制格式。如果主按钮、卡片或页面上的文本对比度不足，系统会自动切换为浅色或深色文字。快速换色只需修改主色。如果修改背景色或卡片颜色，请分别在桌面端和手机端检查正文、键盘焦点、等待、错误与成功提示。普通文本建议达到[至少 4.5:1 的对比度](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)。

## 余额和领取状态

页面重新获得焦点时会刷新网络状态。点击余额栏的刷新按钮可手动查询。更新时间取自服务器的余额读数，10 秒内可能复用缓存。Mock 模式使用模拟余额，领取后余额保持不变。真实模式下服务器向 RPC 查询余额，发币前检查手续费和最低储备。余额预警仅作提醒，余额不足、网络暂停、不可用、存在待确认交易或超出预算时，页面会显示原因并暂停领取。隐藏余额和地址仍会获取该网络的可用状态。

提交前，页面按网络在当前标签页的 `sessionStorage` 中记录请求 ID、公开收款地址、申请数量和时间。收到交易哈希后会一并记录。不会保存人机验证凭据，Mock 和真实模式的记录互相隔离。禁用浏览器存储时只能在当前页面内保留记录，刷新后将无法恢复。

页面刷新或重新选择该链后，会按原请求 ID 查询进度，不会自动重新发币。连接中断或暂时查不到记录时，请先核对钱包。原请求未满 24 小时、没有交易哈希且查询返回未找到时，可以选择“重试原请求”。页面会先再次查询，仍无记录才沿用原编号提交。清除记录不会取消链上交易。关闭标签页或在结果页点击“返回领取页”之前，请保存需要留存的交易哈希。

执行 `pnpm check:instance`，重启本地 Mock 预览，切换网络、刷新页面并测试领取。修改打包进镜像的 JSON 或素材后，需重新构建 Docker 镜像。
