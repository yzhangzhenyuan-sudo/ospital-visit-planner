# 看病出行管家

一个面向现场演示的单页就医出行计划 MVP。页面支持全国医院搜索、路线查询、缓冲调整和出发时间倒推，并保留上海长宁区作为可选演示案例。

产品只帮助整理交通和出门准备，不提供诊断、用药建议、急救调度或接诊状态判断。研究资料保留在 `research/`，仍是待验证假设和实施记录。

## 本地演示

直接打开 `index.html` 可以体验单页布局、时间计算、路线选择、缓冲调整、就诊清单和急诊辅助入口。没有 Node 代理或高德 Key 时，固定路线耗时会标明“演示数据 · 非实时”。这些数值是虚构示例，与实际路线无关。

也可以从仓库目录启动静态服务器：

```powershell
python -m http.server 8000
```

打开 <http://127.0.0.1:8000>。医院搜索与实时路线需要下文的 Node 代理。

## Node 代理和高德 Key

需要 Node.js 20.6 或更新版本。Key 需在高德开放平台申请 Web 服务类型。Key 只从 Node 服务的 `AMAP_WEB_KEY` 环境变量读取，浏览器只请求本机代理。

PowerShell 首次配置时复制样例：

```powershell
Copy-Item .env.example .env
```

在本机编辑 `.env`，填写自己的 Web 服务 Key：

```text
AMAP_WEB_KEY=你的本机高德Web服务Key
```

真实 Key 不要写进 HTML、JavaScript、README、截图或 Git。`.env` 和 `.env.*` 已忽略，只有不含值的 `.env.example` 保持跟踪。

启动代理：

```powershell
node --env-file=.env server.js
```

打开 <http://127.0.0.1:8000>。代理只监听本机回环地址，只转发到代码内固定的高德 Web 服务端点。它不会记录精确坐标，不保存地点或预约信息。不要把此开发服务直接公开到公网。

也可以运行仓库的 PowerShell 启动脚本：

```powershell
.\run-local.ps1
```

### 判断 Key 状态

服务启动行只说明 Key“已配置”或“未配置”，不会输出 Key 值。页面调用 `GET /api/status` 读取布尔状态。缺少 Key 时，医院搜索和路线接口会返回清楚的配置错误，演示计划仍可使用。Key 已配置但无权限、配额用尽或高德暂不可用时，页面显示请求失败，并将相应路线恢复为“演示数据 · 非实时”。

## 加载上海演示示例

点击“加载上海示例”后，页面会填写：

- 出发地为“上海市长宁区中山公园附近”。
- 医院搜索词为“上海市同仁医院”。
- 预约时间为本地时区的明天 09:30。
- 到院缓冲为 30 分钟。

随后由本机代理调用高德 POI 文本搜索。手动输入地址时支持全国城市，上海示例仅作为演示预填内容。代码不预置医院地址、坐标或院区。如果结果没有明确匹配上海市同仁医院，页面会要求重新搜索或选择高德实际返回的其他医院。选择 POI 后会请求驾车、公交和步行路线。

示例出发地通过高德地理编码解析。POI 地址和经纬度直接取自当次高德搜索返回。路线耗时只有在对应路线接口成功时显示为真实查询。单个路线失败时，其他成功结果继续显示，失败路线使用虚构耗时并明确标注演示数据。

## API 与数据来源

后端对前端提供以下只读 GET 接口：

- `GET /api/amap/place/search?keywords=...&city=城市名&citylimit=true` 搜索指定城市医院，省略城市时由高德自动识别。
- `GET /api/amap/place/search?keywords=医院&location=经度,纬度` 搜索用户主动定位点附近医院，半径固定为 5 公里。
- `GET /api/amap/place/geocode?address=...` 解析手动输入的出发地。
- `GET /api/amap/place/geocode?coordinates=经度,纬度&coordsys=gps` 转换本次授权得到的 GPS 坐标并逆地理编码。
- `GET /api/amap/route/driving?origin=经度,纬度&destination=经度,纬度` 查询驾车路线。
- `GET /api/amap/route/transit?origin=经度,纬度&destination=经度,纬度&city=城市名` 查询公交换乘，城市参数可由高德自动识别。
- `GET /api/amap/route/walking?origin=经度,纬度&destination=经度,纬度` 查询步行路线。
- `GET /api/amap/isochrone?origin=经度,纬度&mode=driving&minutes=15|30|45` 返回等时圈 GeoJSON Polygon。
- `GET /api/amap/personal-map?origin=经度,纬度&destination=经度,纬度&mode=driving|transit|walking` 生成个人地图导航链接及行程元数据。

代理按高德文档读取 POI 的 `id`、`name`、`address`、`location` 等字段。驾车和步行读取第一条路径的 `duration` 秒、`distance` 米。公交读取第一条换乘方案的 `duration`，并在接口返回时展示步行距离或线路摘要。分钟数按秒数向上取整。耗时是路径规划估算，不保证实际到达时间。

院区与 POI 必须由使用者核对。医院 POI 不证明急诊入口、当前接诊能力或预约有效性。未配置高德 JS API Key 时使用可交互的轻量 3D 微缩沙盘。配置后可接入真实城市 3D 实景。无 Key 模式支持拖拽旋转、滚轮缩放、路线高亮、等时圈开关和演示载具巡航。页面显示真实 POI 与路线摘要，并提供用户主动点击的高德导航链接。

定位说明：只有点击“使用当前位置”或“搜索附近医院”后才调用一次浏览器定位。拒绝、超时或浏览器不支持时可以手动输入。定位不会持续监听、自动选医院、写入浏览器存储或应用日志。点击“打开高德导航”后，起点和所选医院位置会交给高德。

## 建议出发时间

页面始终显示计算关系：

```text
预约时间 - 路程耗时 - 到院缓冲 = 建议出发时间
```

选择路线或移动缓冲滑块会立即重算。跨日结果会显示日期。预约时间早于路线耗时和缓冲总和时，页面会显示不可行提示。

## 急诊入口边界

折叠的辅助入口只提供由用户主动点击的 `tel:120` 和高德“急诊医院”搜索。120 是中国大陆演示配置，部署到其他地区必须重新核验当地号码。搜索结果不能确认医院接诊状态。页面不判断病情，不自动定位、拨号、上传位置或进行急救调度，也不支持车祸自动检测。

## GitHub Pages

GitHub Pages 可以托管静态离线演示，但不能安全地代理 Web 服务 Key。实时路线需要受控后端，不能将 Key 编译进前端或放进公开的静态页面。

## 验证

```powershell
node --check app.js
node --check server.js
node --env-file=.env server.js
```

没有 Key 时仍可完整体验演示路线、3D 沙盘和时间计算。

自动化测试：

```powershell
npm test
```真实高德搜索和路线需使用配置有效、具备相应服务权限且未超配额的 Web 服务 Key。

## 官方文档

- [高德 Web 服务 POI 搜索](https://lbs.amap.com/api/webservice/guide/api/search)
- [高德 Web 服务地理与逆地理编码](https://lbs.amap.com/api/webservice/guide/api/georegeo)
- [高德 Web 服务 GPS 坐标转换](https://lbs.amap.com/api/webservice/guide/api/convert)
- [高德 Web 服务驾车、公交和步行路径规划](https://lbs.amap.com/api/webservice/guide/api/direction)
- [高德导航 URI 路线规划](https://lbs.amap.com/api/uri-api/guide/travel/route)
- [高德 Web 服务 Key 申请说明](https://lbs.amap.com/api/webservice/guide/create-project/get-key)

## 目录

- `index.html` 页面结构与无 JS 地图 Key 的说明。
- `styles.css` 响应式样式、状态展示、焦点状态和减少动态效果支持。
- `app.js` 页面状态、医院确认、路线选择、导航链接和出发时间计算。
- `server.js` Node 原生 HTTP 静态服务与高德 Web 服务代理。
- `run-local.ps1` Windows PowerShell 启动脚本。
- `.env.example` 本机 Key 配置说明，不含 Key。
- `research/` 需求、竞品、急诊边界、来源与验证计划。

## 本地运行与地图 Key

Node.js 20.6+ 可运行 `npm start`，测试使用 `npm test`。复制 `.env.example` 为 `.env`，填写服务端 `AMAP_WEB_KEY`。浏览器 JS 实景模式可选填写 `AMAP_JS_KEY` 与 `AMAP_JS_SECURITY_CODE`，Key 只由服务端读取并通过受控状态接口告知是否可用，未配置时自动使用浅色 3D 微缩沙盘和演示路线。建议将真实位置与预约信息仅用于当前页面，不写入磁盘。

当前分支为 `feat/3d-amap-upgrade`。合并时执行 `git checkout main; git merge feat/3d-amap-upgrade`，配置远端权限后再执行 `git push origin feat/3d-amap-upgrade`。
