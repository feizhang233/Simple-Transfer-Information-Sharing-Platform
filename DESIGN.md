---
version: alpha
name: "款序"
description: "面向小型协作团队的中文资金工作台，以安静的紫色账页和清晰的数据层级承载付款、账户与余额盘点。"
colors:
  primary: "#6750A4"
  primary-dark: "#50378D"
  primary-soft: "#EEE8FA"
  primary-faint: "#F7F3FF"
  ink: "#1E1B26"
  muted: "#6D6879"
  line: "#E5E1EA"
  surface: "#FFFFFF"
  surface-low: "#F8F7FA"
  success: "#1F7A59"
  warning: "#9A6500"
  info: "#27638B"
  danger: "#B3261E"
typography:
  sans:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
rounded:
  DEFAULT: "0.75rem"
  sm: "0.5rem"
  md: "0.875rem"
  lg: "1.125rem"
  pill: "999px"
spacing:
  control: "0.625rem"
  card: "1.125rem"
  page: "2rem"
  section-gap: "1.5rem"
components:
  button: {}
  card: {}
  dialog: {}
  input: {}
  table: {}
---

# 款序 Design System

## Overview

### Creative North Star

界面参考一册被认真维护的团队资金账簿：纸面层级清楚、日期是天然索引、数字必须稳定对齐，但整体仍然是现代协作软件。账户余额页的“日期账页印章 + 历史日期书脊”是唯一允许更鲜明的识别元素，其余操作保持克制。

### Product context and register

- **Audience and primary job:** 小型团队的财务录入、付款执行、复核与管理员，需要快速处理付款、维护自有账户并定期记录余额。
- **Target market and evidence:** 当前仓库产品说明与界面内容采用人民币和简体中文；不据此推断更具体的法域或监管范围。
- **Locale and language policy:** 产品自有文案使用 `zh-CN`；日期存储为 ISO date-only，金额以人民币和两位小数显示。
- **Usage scene:** 以桌面浏览器为主的高频内部工作台，同时保持窄屏可完成核心操作。
- **Register:** 产品型后台。任务清晰、状态完整和数据安全优先于品牌装饰。
- **Memorable signature:** 余额快照页把一个统计日期视为一张账页，右侧历史日期像账簿索引。
- **Restraint:** 表单、表格、权限说明、错误与确认必须熟悉直接，不使用花哨图形干扰财务数字。
- **Anti-references:** 不做霓虹金融交易盘、不做拟物银行保险箱、不使用大面积渐变卡片堆叠或无业务意义的 KPI 装饰。
- **Token ownership/runtime mapping:** 成熟代码库继续以 [app/globals.css](app/globals.css) 的 `:root` 变量为运行时唯一来源；本文件镜像已接受的语义值并解释用途。改动系统 token 时须同时更新两处并通过严格 UI 审计。

## Colors

紫色只承担品牌、当前导航和主操作；白色与 `surface-low` 形成主要账页层级。绿色、琥珀、蓝色、红色分别只表示成功、警示、信息与危险，不依赖颜色单独传递含义。焦点使用 primary 的半透明外圈；高对比模式交还系统颜色。

## Typography

中文正文使用系统中文无衬线回退，避免远程字体造成首屏位移。标题通过字号和紧凑字距建立层级；金额与账号使用等宽数字特性，账号局部可使用 `mono`。英文 eyebrow 仅作低权重栏目索引，实际操作名称保持中文。

## Layout

固定左侧导航在桌面为 232px，中等宽度折叠为 76px，窄屏转为可关闭抽屉。页面最大宽度由各工作流决定，基础页边距 32px。卡片内部遵循 18–20px 的稳定密度。数据表或账页拥有自己的横向/纵向滚动，不通过共享祖先裁剪长表单。

## Elevation & Depth

静态层级优先使用浅色面与 1px 边框；主要卡片使用 `--shadow` 的低对比双层阴影。对话框、抽屉和通知是更高层级，允许更明显阴影。普通字段和表格行不添加阴影。

## Shapes

普通字段与图标容器使用 8–14px 圆角，卡片使用 14–18px，主按钮与导航项使用胶囊形。危险操作沿用同一几何体系，通过语义色、图标和明确动词区分，不使用夸张尖角。

## Components

### Foundational visual states

所有可点击控件具备默认、hover、focus-visible、pressed、disabled/busy 状态。数据加载保留容器几何并使用应用内加载提示；不默认使用骨架屏。错误在字段或页面范围内持续显示，并提供恢复动作。

### Buttons and actions

`primary` 只用于每个区域的主要提交，`secondary` 用于取消、下载和辅助动作，`danger` 只用于不可恢复删除。忙碌状态保持按钮尺寸并禁止重复提交。

### Navigation and data display

左侧导航按“付款管理”“资金管理”归属分组；面包屑复述同一层级。金额右对齐并使用 tabular numbers。余额快照的近期日期列表是有上限的导航索引，不是无限滚动信息流。

### Forms and overlays

表单由应用负责验证并使用 `noValidate`；错误文本与字段关联。金融账户选择沿用项目 `ChoiceSelect`，简单稳定的日期输入接受平台原生日历。弹窗使用应用自有遮罩、明确标题、取消与真实动作动词；浏览器原生 alert/confirm/prompt 不属于产品 UI。

### Iconography

统一使用 Lucide 线性图标，常用尺寸 16–21px。图标只辅助理解；导航、保存、删除和关闭均保留可访问名称或可见文字。

### Motion

动效仅解释层级和状态。参考 [Art Design Pro 的路由过渡](https://github.com/Daymychen/art-design-pro/blob/main/src/assets/styles/core/router-transition.scss) 的 opacity / transform 与集中时长配置，在本平台使用更短的操作反馈：`--motion-fast: 140ms`、`--motion-normal: 200ms`、`--motion-enter: 220ms`、`--ease-out: cubic-bezier(.2,.8,.2,1)`。页标题位移 6px、对话框 8px、订单抽屉 24px；不做整屏滑动。

登录表单立即显示，不使用入场等待或大面积动态背景。顶部栏及遮罩使用实色/半透明面，不叠加 backdrop-filter。禁止 transition: all、动画宽高或永久 will-change。承载 fixed 抽屉的页面祖先不做 transform 动画，避免进场时改变定位参照。`prefers-reduced-motion` 下取消位移、缩放与过渡，不延迟内容出现。

分类筛选采用紧凑的有文字按钮；订单分类为「承包费、工资、一般开支、对内转账」，历史空值显示「未分类」。分类不替代付款类型与流程状态。列表固定每页 25 笔，表格自身保持稳定高度并滚动，抽屉和长表单独立滚动。

### Content and data visualization

文案使用直接中文动词，例如“保存本日余额”“放弃修改”“重新加载”。金额统一通过 `Intl.NumberFormat(zh-CN, CNY)` 格式化。图表颜色与状态色一致，并始终提供文字和数据表替代。

## Do's and Don'ts

- **Do:** 把日期、账户身份、金额与修改人同时呈现，让余额记录可追溯。
- **Do:** 复用左侧导航、按钮、字段、通知和错误词汇，保持跨页面行为一致。
- **Don't:** 用浏览器确认框、只靠颜色的状态或只保存在 localStorage 的财务记录。
- **Don't:** 为一个新功能改写整套品牌色、字体或圆角，也不要用装饰性大数字替代可操作账页。
