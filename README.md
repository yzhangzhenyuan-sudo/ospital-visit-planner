# 看病出行管家

手机优先的一页式预约出发计划 MVP。用户可以确认出发地、医院 / 院区和预约时间，比较路线耗时，调整到院缓冲，查看建议出发时间并勾选通用准备项。该产品方向仍是待验证假设，当前实现不代表已验证的用户需求或市场优势。

## 离线演示

打开 `index.html` 即可使用固定虚构数据完成门诊流程。也可以从仓库根目录运行静态服务器：

```powershell
python -m http.server 8000
```

然后打开 <http://localhost:8000>。离线演示不需要 Key、登录、网络或真实地点。示例出发地“示例市·云桥小区”、医院“示例市中心医院（东院区）”以及驾车 35 分钟、公交 50 分钟、步行 130 分钟均为固定虚构值。默认公交和 30 分钟缓冲得到 08:10。页面持续标注“演示数据 · 非实时路线或医院信息”。固定耗时只用于体验交互和倒推计算。

## 可选的高德实时路线

实时 POI 和路线使用高德 Web 服务 API。项目没有 JavaScript 地图 SDK，也不使用 JS API Key 或浏览器安全码。Web 服务 Key 只由本机 Node 代理从 `AMAP_WEB_KEY` 环境变量读取，浏览器不会收到 Key。

需要 Node.js 20.6 或更新版本。PowerShell 中复制空值样例：

```powershell
Copy-Item .env.example .env
```

在本机编辑 `.env`，填写从高德开放平台为 Web 服务 API 申请的 Key：

```text
AMAP_WEB_KEY=在这里填写本地Key
```

不要把真实 Key 放入聊天、HTML、JavaScript、截图、日志或 Git。`.env` 已加入 `.gitignore`。启动本机服务：

```powershell
node --env-file=.env server.js
```

打开 <http://127.0.0.1:8000>。服务只监听本机回环地址，并只代理项目需要的高德接口。不要把此开发服务或 Web 服务 Key 直接暴露到公网。生产环境需要单独部署受控代理，并按需增加访问认证和限流。

Windows PowerShell 也可以直接运行仓库里的 `run-local.ps1`：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\run-local.ps1
```

脚本第一次运行时会创建空的 `.env` 并停止。填写 `AMAP_WEB_KEY` 后再次运行即可。`.env` 已被 Git 忽略，脚本不会输出 Key。

### 实际数据流

1. 手动地址在用户点击“查询高德路线”后，经本机代理请求高德地理编码。
2. “使用当前位置”或“搜索附近医院”只在用户点击按钮后请求一次浏览器定位。浏览器 GPS 坐标经高德坐标转换接口从 GPS 坐标转换为高德坐标。附近搜索使用高德 `place/around`，关键词为“医院”，半径 5 公里、按距离排序、每页最多 20 条。页面显示高德返回的中心点距离和查询时间，不生成虚构 POI。
3. 用户自己点击某个医院候选后才选定目的地。页面不根据定位自动替换用户输入的医院。
4. 用户点击路线查询后，本机代理调用高德驾车、公交和步行路径规划接口。公交请求使用解析出的起点城市。页面显示接口耗时、路线距离、来源和查询时间，并说明耗时是估算。
5. 用户点击“在高德地图中继续导航”后，才打开高德导航 URI。此操作会把起点和选定终点交给高德。手机端是否调起高德 App 由设备和浏览器决定。

定位和地址仅用于本次查询。本项目不把它们写入浏览器存储、数据库或应用日志。医院 POI 不能确认急诊入口、接诊能力、床位或实时接诊状态。导航和路线耗时不保证实际到达时间。

### 配额与失败回退

Web 服务 Key 必须由高德开放平台申请。接口配额和 QPS 应在对应账户的高德控制台“流量分析 / 配额管理”核对，本项目不假设固定配额。[高德 Key 创建说明](https://lbs.amap.com/api/webservice/guide/create-project/get-key) · [流量限制说明](https://lbs.amap.com/api/webservice/guide/tools/flowlevel)

Key 缺失、网络错误、配额错误或高德未返回完整路线时，固定演示路线会恢复并清楚标记为演示数据。附近医院查询失败时显示无实时候选结果，用户可以手动输入地点继续体验演示计划。Key 尚未配置时，位置和实时查询按钮不可用，主流程仍可使用。

## 急诊入口

页面底部的次要入口提供 `tel:120` 和用户主动点击的高德“急诊医院”搜索链接。120 是中国大陆演示配置，其他地区需先核对当地急救号码。地图结果只是地点候选，不能证明医院已确认接诊。页面不会自动定位、拨号、分享位置、判断病情或进行急救调度。紧急情况下不需要先使用本页面。

## GitHub Pages

仓库根目录的 `index.html` 可作为静态页面部署到 GitHub Pages。Pages 部署只提供离线演示，无法安全读取 Web 服务 Key 或运行本机 API 代理。不要把 Key 放到 Pages Secrets 后再编译进前端文件。

## 高德官方接口参考

- [POI 搜索](https://lbs.amap.com/api/webservice/guide/api/search)
- [地理与逆地理编码](https://lbs.amap.com/api/webservice/guide/api/georegeo)
- [GPS 坐标转换](https://lbs.amap.com/api/webservice/guide/api/convert)
- [驾车、公交和步行路径规划](https://lbs.amap.com/api/webservice/guide/api/direction)
- [高德导航 URI 参数](https://lbs.amap.com/api/uri-api/guide/travel/route)

## 文件

- `index.html` 页面结构、授权说明和演示数据。
- `styles.css` 手机与桌面布局、焦点状态和可访问性样式。
- `app.js` 页面交互、定位授权触发、API 状态、演示回退和时间倒推。
- `server.js` 本机静态服务器和高德 Web 服务代理。
- `run-local.ps1` Windows PowerShell 启动脚本。
- `.env.example` 不含 Key 的本机配置样例。
- `research/` 需求证据、急诊边界、用户验证和 MVP 执行计划。
