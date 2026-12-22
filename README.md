# 装维水印相机

面向装维、巡检、施工等外勤场景的安卓水印相机。拍照 / 录像时自动叠加时间、地点、经纬度、天气、责任人等信息，支持内容指纹与二维码校验，照片可保存本机或上传到企业云端归档。

当前版本：**v1.9.22**（versionCode 49）

---

## 功能一览

### 拍摄与水印
- **照片 / 视频双模式**：取景、拍照、录像一套界面切换；视频录制时逐帧叠加当前水印
- **9 种水印版式**：时间地点、紧凑定位、品牌宣传、工程卡片、简洁叠加、底部横幅、网格卡片、胶囊标签、工单票据
- **33 个内置模板**：安全巡检、竣工验收、装维签到、车辆出行、基站维护、设备巡检、质量抽检、培训记录、资产登记、外勤打卡、宽带测速、会议记录、客户回访、施工工单、隐患上报、物资盘点、消防检查等，另可保存自定义模板
- **品牌与样式自定义**：联通 LOGO、品牌名、标语、主色、字段开关、字段名称、水印缩放与透明度
- **水印字段**：时间、地点、经纬度、方向角、天气、海拔、责任人、备注、自定义内容、防伪码
- **内容指纹**：照片内容 SHA-256 摘要、8 位短码与指纹二维码，便于事后核验
- **出图能力**：EXIF 写入、原图/水印图双图输出、连拍、延迟拍摄、输出画质可选（原图 / 2K / 1080P）
- **拍摄增强**：美颜、实时滤镜、变焦、闪光灯、**点击对焦**（开流自动连续对焦，点屏幕在点击位置显示对焦框并触发单次自动对焦、成功后变绿，1.4 秒后恢复连续对焦；前置自动换算镜像坐标，不支持对焦约束的设备自动降级不报错）
- **人像美颜（参考美图秀秀人像美容）**：
  - 肤质：磨皮、美白、红润、祛斑（淡化痘印/斑点）
  - 脸型：瘦脸、小脸
  - 五官：大眼、瘦鼻、亮眼（提亮眼神光 / 眼白）
  - 一键美颜三档预设「自然 / 清透 / 精致」+ 九维精调滑块，参数拍照与照片编辑共用并持久化
  - 取景与录像实时生效磨皮 / 美白 / 红润；拍照成片、相册导入照片预览与照片编辑按人脸定位生效祛斑、瘦脸、小脸、大眼、瘦鼻、亮眼（自动保留五官边缘）
  - 功能面板「按住对比」随时查看无美颜/无滤镜原图，松开恢复
- **批量水印**：多选照片一次性套用当前水印并保存到相册
- **相册导入预览**：从相册选照片后进入「照片预览」页，实时显示带水印与美颜效果；可重选、编辑（滤镜 / 美颜 / 调节 / 旋转翻转）、保存水印照片，超大照片自动压缩到 2560px 内保证预览流畅

### 定位与地址
- 自动定位并在水印中显示完整地址，坐标统一为高德 / 腾讯地图通用的 **GCJ-02**（系统 WGS-84 自动纠偏，境外坐标不转换）
- 地址样式为 **「市 + 区 · 小区/楼宇/地标」**（如 `莆田市荔城区 · 天通泰家苑`），省略省名、不写“附近”
- 地址反查顺序：高德官方接口（需在设置里填写「Web 服务」Key，小区/楼栋级最准）→ 内置高德网页版反查（免 Key）→ 备用免费源
- 定位精度加固：丢弃超过 30 秒的旧缓存与 (0,0)/越界垃圾点；新鲜点按精度分档确认（≤8 米 0.25 秒、≤20 米 0.7 秒，期间更准的点可替换，4.5 秒 ≤50 米、9 秒 ≤150 米），相近点加权融合平滑 GPS 抖动；粗点落地后继续监听最多 45 秒，拿到明显更准的点自动更新坐标与地址；原生端连续监听 GPS/网络点 25 秒
- 粗略定位提示：精度差于 500 米时明确提示到系统设置把位置权限改为「精确位置」（Android 12+ 只授权大致位置会偏数公里）；切回前台自动补定位、补地址

### 本地与云端
- **免登录本地模式**：跳过登录直接拍，照片存进本机「我的 → 个人网盘」，离线也能浏览
- **账号与云端归档**：登录后照片按工号归集上传到企业对象存储，本机不留档；云端相册可看大图、复制 1 小时有效的分享链接、存回相册或删除
- **上传队列**：查看失败原因、单独重试或丢弃；上传失败的照片暂存应用私有目录，联网后自动补传，传完即删
- **账号安全**：密码 PBKDF2 加盐哈希保存，支持 6 位重置码自助重设密码

### 工具与其他
- 校时：检测设备时钟偏差并支持校正
- 在线升级：冷启动、回到前台、联网恢复与常驻前台每 5 分钟自动检查更新（启动拉取失败自动重试两次）；弹窗展示更新说明，应用内下载并安装新版本，关闭过的版本不会反复打扰、发布新版会再次推送
- 远程配置：支持从远端下发配置项

---

## 技术架构

- **前端**：单页应用 `www/index.html`（原生 HTML/CSS/JS，无框架），Capacitor 6 打包进 Android WebView
- **原生桥（`@JavascriptInterface`）**：
  - `LocalStore.java`：本机文件读写、分片写入视频、保存系统相册
  - `CloudQueue.java`：云端上传队列、S3 直传与失败补传
  - `S3Client.java`：对象存储签名与上传
  - `MainActivity.java`：权限、原生定位、HTTP 反查、APK 下载安装等桥接
- **资源**：`www/assets/` 水印 LOGO 素材；`www/exif.js`、`fingerprint.js`、`lunar.js`、`scan.js` 为本地脚本库

### 目录结构

```
.
├── www/                      # 前端页面与资源（修改源码从这里开始）
│   ├── index.html            # 单文件应用：界面、水印绘制、定位、上传、升级逻辑
│   ├── assets/               # 品牌 LOGO 等图片
│   └── *.js                  # EXIF / 指纹 / 农历 / 扫码 辅助脚本
├── android/                  # Capacitor 生成的安卓工程
│   └── app/src/main/
│       ├── java/com/zhuangwei/watermarkcam/
│       │   ├── MainActivity.java
│       │   ├── LocalStore.java
│       │   ├── CloudQueue.java
│       │   └── S3Client.java
│       ├── assets/public/    # 由 npx cap copy android 同步的网页资源
│       └── res/
├── update-host/              # 线上升级源发布目录（version.json + 当前 APK）
├── version.json              # 本地更新清单副本
├── 水印相机_vX.Y.Z_debug.apk  # 当前版本安装包
├── .workbuddy/
│   ├── memory/               # 开发日志
│   └── tests/                # Puppeteer 界面回归脚本（ui-*.js）
├── capacitor.config.json
└── package.json
```

---

## 开发与构建

### 环境要求
- Node.js 18+
- JDK 17（`JAVA_HOME` 指向 JDK 17）
- Android SDK（Gradle 离线构建需本地已有依赖缓存）
- Chrome（运行界面回归测试用）

### 同步前端资源到安卓工程

```bash
npx cap copy android
```

### 构建调试安装包

```bash
# Windows PowerShell
$env:JAVA_HOME = "C:\Users\91596\tools\android-build\jdk17"
cd android
.\gradlew.bat assembleDebug --offline --console=plain
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`

### 发版步骤
1. 修改 `android/app/build.gradle` 中的 `versionCode`（+1）与 `versionName`
2. `npx cap copy android` 后重新构建 APK
3. 复制为 `水印相机_vX.Y.Z_debug.apk`，同步到根目录与 `update-host/`
4. 更新 `version.json` 与 `update-host/version.json`（版本号、APK 直链、更新说明、包大小）
5. 将 `update-host/` 发布到静态托管升级源；旧版本 APK 用下线提示文件同名覆盖

---

## 测试

`.workbuddy/tests/ui-*.js` 共 29 个 Puppeteer 无头 Chrome 回归脚本，使用假摄像头、假定位与模拟原生桥，覆盖：

| 脚本 | 范围 |
|---|---|
| `ui-cam.js` / `ui-video.js` / `ui-video-save.js` | 拍照、录像、分片保存与相册落盘 |
| `ui-focus.js` | 点击对焦：连续对焦初始化、单次对焦 + 点选区域、对焦框样式与自动消失、约束被拒/不支持降级 |
| `ui-import.js` | 相册选照片进入预览页：水印预览、重选、编辑、保存回相机、大图缩放、容错与小屏适配 |
| `ui-logo.js` / `ui-styles.js` / `ui-addr-style.js` | LOGO 完整性、9 种版式、33 模板 |
| `ui-geo.js` / `ui-locacc.js` / `ui-geo-fine.js` / `ui-amap.js` / `ui-amap-web.js` / `ui-addr.js` / `ui-addr-auto.js` | 定位、坐标纠偏、分档确认与粗点精化、地址反查与自动重试 |
| `ui-update.js` / `ui-update-style.js` / `ui-update-fit.js` | 在线升级逻辑、弹窗样式与多屏尺寸显示完整性 |
| `ui-update-push.js` | 更新推送可靠性：冷启动/回前台补查、失败自动重试、关闭版本不重复弹 |
| `ui-login.js` / `ui-cloud.js` / `ui-remotecfg.js` | 登录、云相册 / 上传、远程配置 |
| `ui-album.js` / `ui-local.js` / `ui-beauty.js` / `ui-beauty-edit.js` / `ui-clock.js` / `ui-perf.js` / `ui-v18.js` | 相册、本地网盘、美颜算法与精调面板、照片编辑美颜（祛斑/亮眼/瘦鼻/小脸/对比原图/视频美颜）、校时、性能、历史功能回归 |

运行单个脚本：

```bash
node .workbuddy/tests/ui-update-style.js
```

运行全部：

```bash
for f in .workbuddy/tests/ui-*.js; do echo "== $f"; node "$f"; done
```

---

## 在线升级源

- 升级清单：`https://watermark-cam-update.app.workbuddy.host/version.json?sharecode=QZM4JCRY6A`
- 清单字段：`versionCode`、`versionName`、`apkUrl`、`notes`（多行文本，逐行显示为项目符号）、`size`
- App 启动约 2 秒后自动检查，版本较旧时弹出更新弹窗；也保留旧地址自动迁移到内置升级源

---

## 说明

- 水印内容可手动修改，不具备防篡改能力；对外提交前请确认内容与实际施工一致，涉及客户信息时注意脱敏
- 部分功能依赖网络、定位权限以及企业云端服务配置；定位与地址受设备 GPS 与网络环境影响
- 仓库内 `*.apk` 为调试签名安装包，仅用于内部测试与分发
