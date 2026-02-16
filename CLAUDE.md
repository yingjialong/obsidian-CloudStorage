# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

OBCS (Obsidian Cloud Storage) 插件客户端，将 Obsidian Vault 中的附件自动上传到云存储（插件提供的 Wasabi S3 或自定义 S3），并自动更新 Markdown 中的链接指向云端地址。

## 关联项目：FastAPI 后端

- **项目路径**: `/Users/majiajun/workspace/obcs-fastapi/`
- **详细文档**: `/Users/majiajun/workspace/obcs-fastapi/CLAUDE.md`
- **技术栈**: Python ≥3.13, FastAPI 全异步, MySQL + Redis + MongoDB + Wasabi S3
- **双服务架构**: `server_fa.py`(端口 5001, 主 API) + `preview_fa.py`(端口 5002, 文件预览/CDN)
- **关系**: 本插件是后端的唯一客户端调用方。联调时需同时打开两个项目对照接口

### 前后端交互概览

```
插件客户端
  ├── API 调用 ──→ server_fa (5001): 认证、上传编排、用户管理、支付
  ├── 直传 S3 ──→ Wasabi S3 (通过 presigned URLs，后端不经手文件数据)
  └── 分享链接 ──→ preview_fa (5002): 文件访问、预览、CDN
```

### 前后端 API 对应关系

客户端 `apiRequests.ts` 中的函数与后端端点映射:

| 客户端函数 | 后端端点 | 说明 |
|-----------|---------|------|
| `apiRequestByAccessToken()` | 通用封装 | Authorization: Bearer {access_token} |
| `apiRequestByRefreshToken()` | 通用封装 | Authorization: Bearer {refresh_token} |
| `refreshAccessToken()` | `POST /api/refresh_access_token` | 错误码 6001 时自动触发 |
| `getTempToken()` | `POST /api/get_temp_token` | 临时令牌 |
| `actionDone()` | `POST /api/action_done` | 用户行为记录 → MongoDB |
| `recoverAccount()` | `POST /api/recover_account` | 灾难恢复，300 秒超时 |

### 认证协作

- 客户端密码用 SHA-256 哈希后传输，后端再用 bcrypt 二次哈希存储
- Access Token 有效期 1 天，Refresh Token 有效期 365 天
- API 返回错误码 **6001** 时，客户端自动调用 refresh 接口获取新 token
- 后端错误码体系见后端 `src/error_codes.py`（1001-9010）

## Build Commands

```bash
npm run dev    # 开发模式（esbuild 监听，自动重新构建）
npm run build  # 生产构建（TypeScript 类型检查 + esbuild 打包）
npm run version # 版本更新（同步 manifest.json 和 versions.json）
```

构建入口: `src/main.ts` → 输出: `main.js` (CommonJS, ES2018)。配置在 `esbuild.config.mjs`。无测试框架，无 lint 配置。

## Architecture

### 入口与核心类

`src/main.ts` 中的 `CloudStoragePlugin extends Plugin` 是插件入口。注册命令（`upload-attachments`、`upload-attachments-in-current-file`）、事件监听（`file-menu`、`vault.modify`、`vault.create`）和设置面板。

### 模块划分

```
src/
├── main.ts                    # 插件主类，生命周期管理，命令/事件注册
├── types.ts / types.d.ts      # CloudStorageSettings 接口和类型定义
├── constants.ts               # API URL、默认配置、版本号
├── api/
│   └── apiRequests.ts         # 所有后端 API 调用（认证、令牌刷新、恢复等）
├── uploadManager/
│   ├── filesUploadManager.ts  # 文件上传编排（重试、进度、文件处理）
│   ├── customS3.ts            # 自定义 S3 上传实现
│   ├── obcsS3Client.ts        # 插件提供的 S3 客户端（含 ObsHttpHandler）
│   ├── updateFileReferences.ts # 上传后更新 Markdown 链接引用
│   └── uploadStatusTracker.ts # 上传进度跟踪
├── recovery/
│   └── scanVaultLinks.ts      # 扫描 Vault 中的 OBCS 链接用于账户恢复
├── ui/
│   ├── settingTab.ts          # 主设置面板 UI
│   ├── modals.ts              # 通用模态框（注册、登录、密码等）
│   ├── RecoverAccountModal.ts # 灾难恢复弹窗
│   └── LoginRecoveryModal.ts  # 登录恢复弹窗
└── utils/
    ├── common.ts              # 工具函数（hash、验证、通知、MD5）
    ├── Locker.ts              # Lock（阻塞 FIFO 锁）和 NonBlockingLock
    ├── baseTypes.ts           # 基础类型（避免循环依赖）
    ├── baseTypesObs.ts        # Obsidian 相关类型
    └── getMimeType.ts         # MIME 类型映射
```

### 核心数据流

1. **文件上传（三阶段 presigned URL 直传）**: 文件事件 → `autoHandleNewAttachments()` → `FilesUploadManager` → 后端 `init_upload` 获取 presigned URLs → 直传 S3 → 后端 `complete_upload` → `updateFileReferences` 更新链接 → 本地文件处理
2. **链接更新**: 上传成功后获得 `bucketid/public_code/private_code/fileKey`，正则替换 `[[filename]]` 或 `[text](filename)` 为 `https://link.obcs.top/{public|private}/{folder_id}/{code}/{filename}`
3. **账户恢复**: `scanVaultForObcsLinks()` 扫描 Vault 中 `https://link.obcs.top/` 开头的链接 → 提取 folder_id → 调用后端 `/recover_account` API

### 并发控制

`src/utils/Locker.ts` 提供两种锁:
- `Lock`（阻塞 FIFO 锁）: 用于 `updateFileReferences`，确保链接更新严格顺序
- `NonBlockingLock`（非阻塞锁）: 用于文件上传，立即返回避免重复上传

### S3 客户端特殊处理

`ObsHttpHandler`（`obcsS3Client.ts`）用 Obsidian 的 `requestUrl` 替代浏览器 fetch，绕过 CORS 限制。自定义 S3 也通过类似方式处理。

## Key Configuration

- `manifest.json`: 插件元数据（id: `cloud-storage`，当前版本 `1.6.34`）
- `src/constants.ts`: API 端点 URL、默认上传大小限制、版本号。本地调试可取消注释本地 URL（注意: constants 中 VERSION 和 manifest.json 中 version 可能不同步）

## Runtime Dependencies

- `@aws-sdk/client-s3`: S3 SDK v3（文件上传）
- `axios`: HTTP 客户端
- `crypto-js`: SHA-256 密码哈希
- esbuild external: `obsidian`, `electron`, `@codemirror/*`, `@lezer/*`（由 Obsidian 运行时提供）

## Release Flow

通过 git tag 推送触发 `.github/workflows/release.yml`，Ubuntu + Node 18 构建并创建 GitHub Release 草稿。
