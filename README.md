# 双桅海盗船 · Pirate Ship 3D Viewer & Pirate Tidebreaker

本项目包含高精度双桅海盗船 3D 模型（`Pirate_Ship.glb`，999 个部件、122,826 个三角面）的 **实时 PBR 3D 预览器** 与 **Three.js 3D 风暴竞速游戏《破潮海盗船》**。

![破潮海盗船游戏实机截图](./game/assets/cover.png)

## 快速启动

```bash
npm install
npm start
```

启动后访问：
- **高精度 3D 模型预览器**：`http://127.0.0.1:8080/`
  - 程序化高精度 PBR 材质（木纹/填缝法线、麻布船帆、绞股麻绳、铸铁火炮、鎏金雕饰、铅框船窗）与自动补全盒式投影 UV
  - 自定义 GLSL 动态海面（菲涅耳反射、太阳碎光、水线泡沫与尾迹）
  - 4 种光照氛围（海上暮色 / 晴空碧海 / 月夜航行 / 展台精览）、6 个平滑机位、2K/4K 软阴影与 PBR 贴图对比开关
- **3D 风暴竞速游戏《破潮海盗船 · Pirate Tidebreaker》**：`http://127.0.0.1:8080/game/`
  - 驾驶双桅海盗船穿越风暴群岛，跃过浪尖获取乘风加速、避开锋利暗礁，在 65 秒倒计时结束前冲过 8 个检查点中的至少 6 个
  - 360° 风暴日落天空与体积云层 + PMREM 实时环境反射 + 物理光照海面 + 雕刻多峰群岛与水花粒子特效
  - 操作：`A / D` 或左右方向键转向 · `W` 加速 · `S` 减速 · `空格` 跳浪 · 鼠标/触屏滑动操舵 · `P / Esc` 暂停 · `R` 重开

## 目录结构

```text
.
├── Pirate_Ship.glb          # 高精度双桅海盗船 3D 模型
├── index.html               # 高精度 PBR 3D 预览器入口
├── app.js                   # Three.js 场景、光照、后处理与交互控制
├── textures.js              # 程序化 PBR 贴图与法线生成器
├── ocean.js                 # 自定义 GLSL 动态海面着色器
├── styles.css               # 预览器界面样式
├── server.js                # 零依赖本地静态 HTTP 服务
└── game/                    # 3D 风暴竞速游戏《破潮海盗船》
    ├── index.html
    ├── style.css
    ├── logic.js             # 30Hz 确定性竞速逻辑
    ├── client.js            # 游戏主循环、交互控制与船模渲染
    ├── materials.js         # 程序化海面/礁石/石塔/旗帜 PBR 材质生成
    ├── ocean.js             # Gerstner 风暴海浪与船尾尾迹着色器
    ├── weather.js           # 风暴日落天空、雨雪水花粒子与后处理管线
    ├── world.js             # 岛屿、暗礁、检查点烽火台与海鸟群生成
    └── assets/
        ├── cover.png
        └── icon.svg
```
