import { App, ButtonComponent, Modal, Setting } from 'obsidian';
import CloudStoragePlugin from '../main';
import { hashPassword, popNotice, validateEmail, validatePassword } from '../utils/common';
import { scanVaultForObcsLinks } from '../recovery/scanVaultLinks';
import { recoverAccount, RecoveryResponse } from '../api/apiRequests';

/**
 * 灾难恢复弹窗（从 UserTypeModal "Recover my data" 入口触发）。
 * 流程：输入邮箱密码 → 扫描 Vault → 调用恢复 API → 保存 token。
 * 沿用现有 Promise resolve 模式（与 UserTypeModal 一致）。
 */
export class RecoverAccountModal extends Modal {
    plugin: CloudStoragePlugin;
    resolve: (value: boolean) => void;
    reject: () => void;

    private emailInput: string = '';
    private passwordInput: string = '';
    private statusEl: HTMLElement;
    private recoverBtn: ButtonComponent;
    private backToRegisterBtn: ButtonComponent | null = null;

    constructor(
        app: App,
        plugin: CloudStoragePlugin,
        resolve: (value: boolean) => void,
        reject: () => void
    ) {
        super(app);
        this.plugin = plugin;
        this.resolve = resolve;
        this.reject = reject;
    }

    onOpen() {
        const { contentEl } = this;

        contentEl.createEl('h2', { text: 'Recover Your Data' });

        contentEl.createEl('p', {
            text: 'Enter the email and a new password to recover your cloud storage data. We will scan your vault for existing OBCS links to verify ownership.',
            cls: 'custom-setting-item-description'
        });

        // 邮箱输入
        new Setting(contentEl)
            .setName('Email')
            .setDesc('The email you registered with')
            .addText(text => text
                .setPlaceholder('your@email.com')
                .onChange(value => { this.emailInput = value; }));

        // 密码输入
        new Setting(contentEl)
            .setName('New Password')
            .setDesc('Set a new password (at least 8 characters)')
            .addText(text => text
                .setPlaceholder('At least 8 characters')
                .onChange(value => { this.passwordInput = value; }));

        // 进度状态显示
        this.statusEl = contentEl.createEl('p', { text: '', cls: 'recovery-status-text' });

        // 按钮容器
        const buttonContainer = contentEl.createDiv({ cls: 'custom-modal-button-container' });

        // 开始恢复按钮
        this.recoverBtn = new ButtonComponent(buttonContainer);
        this.recoverBtn
            .setButtonText('Start Recovery')
            .setCta()
            .onClick(() => this.startRecovery());
    }

    /**
     * 执行恢复流程：校验 → 扫描 → API 调用 → 保存 token。
     * 支持多 folder_id：发送所有候选让服务端逐个尝试。
     */
    private async startRecovery() {
        // 1. 校验输入
        if (!validateEmail(this.emailInput)) {
            popNotice(true, 'Please enter a valid email address.');
            return;
        }
        if (!validatePassword(this.passwordInput)) {
            popNotice(true, 'Password must be at least 8 characters.');
            return;
        }

        // 禁用按钮，防止重复点击
        this.recoverBtn.setDisabled(true);
        this.removeBackToRegisterBtn();

        try {
            // 2. 扫描 Vault
            this.setStatus('Scanning vault for OBCS links...');
            const scanResult = await scanVaultForObcsLinks(this.app);
            console.info('Recovery scan result:', scanResult);

            // 3. 检查扫描结果
            if (scanResult.folder_ids.length === 0 && scanResult.links.length === 0) {
                // 没有找到任何链接
                this.setStatus('No OBCS links found in your vault. Cannot perform self-service recovery. Please contact support@antmight.com');
                this.showBackToRegisterBtn();
                this.recoverBtn.setDisabled(false);
                return;
            }

            if (scanResult.folder_ids.length === 0 && scanResult.links.length > 0) {
                // 找到链接但无法提取 folder_id（异常情况）
                this.setStatus('Found links but could not extract folder IDs. Please contact support@antmight.com');
                this.showBackToRegisterBtn();
                this.recoverBtn.setDisabled(false);
                return;
            }

            this.setStatus(`Found ${scanResult.links.length} files (scanned ${scanResult.scanned_files} notes). Recovering...`);

            // 4. 调用恢复 API（传所有 folder_ids，让服务端逐个尝试）
            const hashedPassword = await hashPassword(this.passwordInput);
            if (!hashedPassword) {
                this.setStatus('Password hashing failed.');
                this.recoverBtn.setDisabled(false);
                return;
            }

            let response: RecoveryResponse | null;
            try {
                response = await recoverAccount(
                    this.emailInput,
                    hashedPassword,
                    null,                      // 不再使用单个 folder_id
                    scanResult.folder_ids,     // 传所有候选
                    scanResult.links
                );
            } catch (error: any) {
                // 超时或网络错误处理
                console.error('Recovery API error:', error);
                this.setStatus(
                    'Recovery request timed out or failed. The recovery may still be processing on the server. ' +
                    'Please try logging in with your email and password to check.'
                );
                this.showBackToRegisterBtn();
                this.recoverBtn.setDisabled(false);
                return;
            }

            if (!response) {
                this.setStatus('Recovery failed: no response from server.');
                this.showBackToRegisterBtn();
                this.recoverBtn.setDisabled(false);
                return;
            }

            // 5. 处理响应
            if (response.error_code === 0) {
                // 恢复成功 — 保存 token 和邮箱
                this.plugin.settings.userInfo.access_token = response.access_token ?? null;
                this.plugin.settings.userInfo.refresh_token = response.refresh_token ?? null;
                this.plugin.settings.userInfo.email = response.email ?? this.emailInput;
                await this.plugin.saveSettings();

                this.setStatus(
                    `Recovery successful! Restored ${response.recovered_files} files ` +
                    `(${response.matched_links} links matched).`
                );
                popNotice(true, 'Account recovered successfully!');

                // 短暂延迟后关闭弹窗
                setTimeout(() => {
                    this.resolve(true);
                    this.close();
                }, 1500);
                return;
            }

            // 恢复失败 — 显示服务端错误信息
            const errorMsg = response.error_message ?? `Error code: ${response.error_code}`;
            this.setStatus(`Recovery failed: ${errorMsg}`);
            this.showBackToRegisterBtn();
            this.recoverBtn.setDisabled(false);

        } catch (error: any) {
            console.error('Recovery process error:', error);
            this.setStatus(`An unexpected error occurred: ${error.message ?? error}`);
            this.showBackToRegisterBtn();
            this.recoverBtn.setDisabled(false);
        }
    }

    /** 更新状态文字 */
    private setStatus(text: string) {
        this.statusEl.textContent = text;
    }

    /** 显示"返回注册"按钮（恢复失败时） */
    private showBackToRegisterBtn() {
        if (this.backToRegisterBtn) return;
        const container = this.contentEl.querySelector('.custom-modal-button-container');
        if (!container) return;
        this.backToRegisterBtn = new ButtonComponent(container as HTMLElement);
        this.backToRegisterBtn
            .setButtonText('Go back to register')
            .onClick(() => {
                this.resolve(false);
                this.close();
            });
    }

    /** 移除"返回注册"按钮 */
    private removeBackToRegisterBtn() {
        if (this.backToRegisterBtn) {
            this.backToRegisterBtn.buttonEl.remove();
            this.backToRegisterBtn = null;
        }
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        // 如果用户直接关闭弹窗（没有走 resolve），返回 false
        this.resolve(false);
    }
}
