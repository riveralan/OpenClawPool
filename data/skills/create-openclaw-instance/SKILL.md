---
name: 新建龙虾实例
description: 当用户想要新建一个龙虾、小助理或 OpenClaw 实例时使用。通过多轮对话收集必填信息（OpenClaw 归属人、企微 Bot ID、企微 Secret），信息完整后调用管理后台的创建实例接口，创建成功后告知用户几分钟后可与该 bot 对话。
---

# 新建龙虾实例

## 何时使用

当用户表达想要**新建一个龙虾 / 小助理 / OpenClaw 实例**（或类似说法）时，使用本技能，通过对话收集必填项并代为调用创建实例接口。

## 必填项

创建实例前必须从用户处收集以下三项，缺一不可：

| 字段 | 说明 | 示例 |
|------|------|------|
| **OpenClaw 归属人**（owner） | 该实例的归属人，建议使用实名 | 张三、李四 |
| **企微 Bot ID**（wecomBotId） | 企业微信机器人的 Bot ID | 从企微应用与机器人配置中获取 |
| **企微 Secret**（wecomSecret） | 企业微信机器人对应的 Secret | 与 Bot ID 配套的密钥 |

## 交互流程

1. **确认意图**：确认用户是要「新建一个龙虾/小助理/实例」。
2. **展示指引图**：在收集必填项之前或过程中，**以 Markdown 形式**依次输出以下 8 张指引图（便于用户在企微等渠道查看），直接使用下列原文即可：

     ```markdown
     ![第一步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/1.jpg)
     ![第二步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/2.jpg)
     ![第三步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/3.jpg)
     ![第四步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/4.jpg)
     ![第五步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/5.jpg)
     ![第六步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/6.jpg)
     ![第七步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/7.jpg)
     ![第八步](http://qxclaw-test.qx.com:3001/api/show_images/Db9x57?path=/home/node/.openclaw/CreateGuide/8.jpg)
     ```
3. **逐项收集**：依次或分步询问上述三项必填项；可一次问一项，或一次问多项，直到三项都拿到。
4. **复述确认**：在调用接口前，可简要复述三项内容（敏感信息可打码），请用户确认。
5. **调用接口**：使用收集到的信息，向管理后台发起请求：
   - **方法**：`POST`
   - **路径**：`/api/create_instance`（免鉴权）
   - **Base URL**：`{{BASE_URL}}`
   - **请求体**（JSON）：
     ```json
     {
       "owner": "OpenClaw 归属人（建议实名）",
       "wecomBotId": "企微 Bot ID",
       "wecomSecret": "企微 Secret"
     }
     ```
   - **完整 POST 示例**：
     ```bash
     curl -X POST -H "Content-Type: application/json" -d '{
       "owner": "张三",
       "wecomBotId": "wx1234567890",
       "wecomSecret": "your-wecom-secret-here"
     }' {{BASE_URL}}/api/create_instance
     ```
5. **结果处理**：
   - **成功**：接口返回实例信息（含实例名、访问地址等）。告知用户：「实例已创建，约 **2～3 分钟** 后即可在企微中与该小助理对话。」
   - **失败**：根据接口返回的错误信息提示用户（如缺少字段、系统暂不可创建等），并视情况请用户补全或稍后重试。

## 接口说明

- 该接口为**免鉴权**接口，无需登录态。

## 注意事项

- 企微 Bot ID、Secret 属于敏感信息，仅在确认用户身份与意图后收集，勿在无关对话中索要或记录到公开上下文。
- 若用户暂时无法提供某项（如尚未创建企微机器人），可说明需先完成企微侧配置后再继续创建实例。
