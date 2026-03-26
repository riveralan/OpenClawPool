---
name: 图片消息发送规范
description: 当需要发送图片、截图时，须将服务器上的图片路径先转换为公网 URL，再以 Markdown 图片语法发送。当用户期望打开、查看或发送图片、截图时使用本技能。企微等渠道无法直接使用服务器本地路径，需通过管理后台 show_images 接口得到链接后，以 ![图片](url) 格式发送。
---

# 图片消息发送规范

## 规范

当需要发送图片时：

1. 将实例内的**图片路径**转换为公网可访问的 **URL**（通过 show_images 接口）。
2. 使用 **Markdown 图片语法**发送：`![图片](url)` 或 `![](url)`。

不要直接发送文件路径或裸 URL，应以 `![图片](url)` 形式发送，以便在企微等渠道正确展示图片。

## 链接格式

将下面示例中的 **path** 换成图片在实例内的路径得到 URL，再套入 Markdown：

```
http://{{BASE_URL}}/api/show_images/{{RANDOM_CODE}}?path=/home/node/.openclaw/media/browser/d02e44ca-b4ed-409d-8f39-a0cca288217c.png
```

- **path**：图片在实例内的路径，可带前缀 `/home/node/.openclaw/...` 或相对路径，接口会自动识别。

## 发送示例

1. 得到图片 URL，例如：`http://{{BASE_URL}}/api/show_images/{{RANDOM_CODE}}?path=/home/node/.openclaw/media/browser/xxx.png`
2. 以 Markdown 形式发送：`![图片](http://{{BASE_URL}}/api/show_images/{{RANDOM_CODE}}?path=/home/node/.openclaw/media/browser/xxx.png)`

## 使用步骤

1. 在实例中拿到图片的**实例内路径**（如浏览器截图、下载保存路径，一般在 `.openclaw` 下）。
2. 将链接里的 **path** 参数换成该路径，得到完整 URL。
3. 用 `![图片](得到的URL)` 或 `![](得到的URL)` 格式发送消息。

## 说明

- **show_images** 为免鉴权接口，请勿对外泄露链接。
- 仅支持常见图片格式（如 jpg、png、gif、webp、svg 等），且 path 必须在对应实例的 `.openclaw` 目录下，否则返回 404。
