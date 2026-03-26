---
name: 本地路径转 URL
description: 将实例内的本地文件路径转换为公网可访问的 URL。与图片消息规范使用同一 show_images 接口。当需要把实例上的文件路径（如截图、下载文件）转成可分享链接时使用本技能。
---

# 本地路径转 URL

## 何时使用

当需要将**实例内的本地文件路径**转换为**公网可访问的 URL** 时使用本技能（例如：用户要分享截图、下载文件链接，或需要以 URL 形式引用实例上的文件）。

## 接口说明

与「图片消息发送规范」使用同一接口：管理后台 **show_images**。

- **URL 格式**：`http://{{BASE_URL}}/api/show_images/{{RANDOM_CODE}}?path=<实例内路径>`
- **path**：文件在实例内的路径，可带前缀 `/home/node/.openclaw/...` 或相对路径，接口会自动识别。
- **限制**：path 必须在对应实例的 `.openclaw` 目录下，否则返回 404。常见图片格式（jpg、png、gif、webp、svg 等）可直接在浏览器或 Markdown 中展示。

## 使用步骤

1. 拿到文件在实例内的**本地路径**（如浏览器截图、下载保存路径，一般在 `.openclaw` 下）。
2. 将下面模板中的 **path** 参数换成该路径，得到完整 URL：
   ```
   http://{{BASE_URL}}/api/show_images/{{RANDOM_CODE}}?path=<替换为实际路径>
   ```
3. 若需以图片形式展示，用 Markdown：`![图片](得到的URL)` 或 `![](得到的URL)`。

## 示例

- 本地路径：`/home/node/.openclaw/media/browser/d02e44ca-b4ed-409d-8f39-a0cca288217c.png`
- 对应 URL：`http://{{BASE_URL}}/api/show_images/{{RANDOM_CODE}}?path=/home/node/.openclaw/media/browser/d02e44ca-b4ed-409d-8f39-a0cca288217c.png`

## 说明

- show_images 为免鉴权接口，请勿对外泄露链接。
- 仅支持实例 `.openclaw` 目录下的文件。
