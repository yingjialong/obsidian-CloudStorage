# UI文案优化与注册验证

## 任务背景

用户反馈了多个界面问题：
1. 新用户注册时密码为空也能注册
2. 数据恢复流程中的文字不专业，"data was lost"等描述让用户感到不安
3. 恢复扫描结果页面的操作指引不清晰（toggle、邮箱含义不明，folder信息用户看不懂）
4. 扫描成功后不应还有"Scan and Preview"按钮
5. 标题中的"(v7)"无意义

## 实施方案

### 1. Sign Up 密码前置验证（settingTab.ts）
- 在 Sign Up 按钮 onClick 处理中，在打开区域选择弹窗之前就检查邮箱和密码
- 空密码会被 `!this.tempPassword` 捕获（hashPassword 对无效密码返回空字符串）

### 2. AccountNotFoundModal 文案优化（modals.ts）
- "Your account data was lost due to a database issue" → "Your account needs to be restored (e.g., after a system update or migration)"
- 按钮文字 "Email is correct, try recovery" → "Confirm email, start recovery"
- 描述文字更专业温和

### 3. RecoverAccountModal 全面重构（RecoverAccountModal.ts）
- 标题："Batch Data Recovery (v7)" → "Data Recovery"
- 描述：改为面向用户的安全说明
- 按钮："Scan and Preview" → "Start Scanning"
- 扫描成功后隐藏扫描按钮
- 候选项显示：
  - Name：显示邮箱（而非 folder_id）
  - Desc：显示用户友好的状态 + 文件数量（去掉 folder 信息）
  - Toggle：添加 tooltip 说明
  - Email：placeholder 改为 "Target email for recovery"
- 在候选列表上方增加操作说明文字
- 所有状态消息改为用户友好的表达
- 新增 getStatusText() 辅助方法

### 4. LoginRecoveryModal 文案优化（LoginRecoveryModal.ts）
- 描述更清晰，说明恢复和注册两个选项
- 按钮文字："Start recovery" → "Recover my data"
- 状态消息更友好

## 变动文件清单

| 文件 | 修改类型 | 说明 |
|-----|---------|------|
| src/ui/settingTab.ts | 修改 | Sign Up 按钮增加密码和邮箱前置验证 |
| src/ui/modals.ts | 修改 | AccountNotFoundModal 和 UserTypeModal 文案优化 |
| src/ui/RecoverAccountModal.ts | 重写 | 全面优化界面、文案、交互逻辑 |
| src/ui/LoginRecoveryModal.ts | 修改 | 文案和引导性描述优化 |

## 测试结果

- TypeScript 类型检查通过
- esbuild 生产构建成功
