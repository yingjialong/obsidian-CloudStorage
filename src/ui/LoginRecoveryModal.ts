import { App, ButtonComponent, Modal } from 'obsidian';
import CloudStoragePlugin from '../main';
import { popNotice } from '../utils/common';
import { scanVaultForObcsLinks } from '../recovery/scanVaultLinks';
import { recoverAccount, RecoveryResponse } from '../api/apiRequests';

/**
 * 登录触发的恢复弹窗。
 * 与 RecoverAccountModal 的区别：
 * - email 预填只读（来自登录表单）
 * - 无密码输入（服务端生成随机密码 + 发密码重置链接）
 * - 恢复失败时提供"注册为新用户"选项
 *
 * 返回值：'recovered' | 'register' | 'cancelled'
 */
export class LoginRecoveryModal extends Modal {
    plugin: CloudStoragePlugin;
    email: string;
    resolve: (result: 'recovered' | 'register' | 'cancelled') => void;

    private statusEl: HTMLElement;
    private buttonContainer: HTMLElement;

    constructor(
        app: App,
        plugin: CloudStoragePlugin,
        email: string,
        resolve: (result: 'recovered' | 'register' | 'cancelled') => void
    ) {
        super(app);
        this.plugin = plugin;
        this.email = email;
        this.resolve = resolve;
    }

    onOpen() {
        const { contentEl } = this;

        contentEl.createEl('h2', { text: 'Account Recovery' });

        contentEl.createEl('p', {
            text: `Attempting to recover data for: ${this.email}`,
            cls: 'custom-setting-item-description'
        });

        contentEl.createEl('p', {
            text: 'Scanning your vault for existing OBCS links...',
            cls: 'custom-setting-item-description'
        });

        // 进度状态显示
        this.statusEl = contentEl.createEl('p', { text: 'Scanning...', cls: 'recovery-status-text' });

        // 按钮容器
        this.buttonContainer = contentEl.createDiv({ cls: 'custom-modal-button-container' });

        // 自动开始恢复流程
        this.startRecovery();
    }

    /**
     * 执行恢复流程：扫描 → API 调用 → 保存 token。
     * 无密码模式：服务端生成随机密码并发送重置链接。
     */
    private async startRecovery() {
        try {
            // 1. 扫描 Vault
            this.setStatus('Scanning vault for OBCS links...');
            const scanResult = await scanVaultForObcsLinks(this.app);
            console.info('LoginRecovery scan result:', scanResult);

            // 2. 无链接或无 folder_id → 直接提供注册选项
            if (scanResult.folder_ids.length === 0) {
                this.setStatus('No OBCS links found in your vault. You can register as a new user.');
                this.showRegisterOrCancelButtons();
                return;
            }

            this.setStatus(
                `Found ${scanResult.links.length} files with ${scanResult.folder_ids.length} folder(s). ` +
                `Recovering... (this may take a moment)`
            );

            // 3. 调用恢复 API（无密码，传所有 folder_ids）
            let response: RecoveryResponse | null;
            try {
                response = await recoverAccount(
                    this.email,
                    null,                   // 无密码，服务端生成
                    null,                   // 不使用单个 folder_id
                    scanResult.folder_ids,  // 传所有候选
                    scanResult.links
                );
            } catch (error: any) {
                console.error('LoginRecovery API error:', error);
                this.setStatus(
                    'Recovery request timed out or failed. The recovery may still be processing. ' +
                    'Please try logging in later to check.'
                );
                this.showRegisterOrCancelButtons();
                return;
            }

            if (!response) {
                this.setStatus('Recovery failed: no response from server.');
                this.showRegisterOrCancelButtons();
                return;
            }

            // 4. 处理响应
            if (response.error_code === 0) {
                // 恢复成功 — 保存 token
                this.plugin.settings.userInfo.access_token = response.access_token ?? null;
                this.plugin.settings.userInfo.refresh_token = response.refresh_token ?? null;
                this.plugin.settings.userInfo.email = response.email ?? this.email;
                await this.plugin.saveSettings();

                let statusMsg = `Recovery successful! Restored ${response.recovered_files} files.`;
                if (response.password_reset_sent) {
                    statusMsg += ' A password reset link has been sent to your email.';
                }
                this.setStatus(statusMsg);
                popNotice(true, 'Account recovered successfully!');

                // 短暂延迟后关闭
                setTimeout(() => {
                    this.resolve('recovered');
                    this.close();
                }, 2000);
                return;
            }

            // FOLDER_NOT_FOUND — 提供注册选项
            if (response.error_code === 9002) {
                this.setStatus('No matching cloud storage data found. You can register as a new user.');
                this.showRegisterOrCancelButtons();
                return;
            }

            // ALREADY_EXISTS — 账号已存在
            if (response.error_code === 9004) {
                this.setStatus('Account already exists. Please go back and login with the correct password.');
                this.showCancelButton();
                return;
            }

            // 其他错误
            const errorMsg = response.error_message ?? `Error code: ${response.error_code}`;
            this.setStatus(`Recovery failed: ${errorMsg}`);
            this.showRegisterOrCancelButtons();

        } catch (error: any) {
            console.error('LoginRecovery process error:', error);
            this.setStatus(`An unexpected error occurred: ${error.message ?? error}`);
            this.showRegisterOrCancelButtons();
        }
    }

    /** 更新状态文字 */
    private setStatus(text: string) {
        this.statusEl.textContent = text;
    }

    /** 显示"注册为新用户"和"取消"按钮 */
    private showRegisterOrCancelButtons() {
        this.buttonContainer.empty();

        const cancelBtn = new ButtonComponent(this.buttonContainer);
        cancelBtn
            .setButtonText('Cancel')
            .onClick(() => {
                this.resolve('cancelled');
                this.close();
            });

        const registerBtn = new ButtonComponent(this.buttonContainer);
        registerBtn
            .setButtonText('Register as new user')
            .setCta()
            .onClick(() => {
                this.resolve('register');
                this.close();
            });
    }

    /** 仅显示"返回"按钮 */
    private showCancelButton() {
        this.buttonContainer.empty();

        const backBtn = new ButtonComponent(this.buttonContainer);
        backBtn
            .setButtonText('Back to login')
            .setCta()
            .onClick(() => {
                this.resolve('cancelled');
                this.close();
            });
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        this.resolve('cancelled');
    }
}
