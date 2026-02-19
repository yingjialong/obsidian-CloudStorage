import { App, ButtonComponent, Modal, Setting, TFile } from 'obsidian';
import CloudStoragePlugin from '../main';
import { DEFAULT_PASSWORD } from '../constants';
import { popNotice, validateEmail } from '../utils/common';
import { scanVaultForObcsLinks } from '../recovery/scanVaultLinks';
import {
    recoveryPreview,
    recoveryExecute,
    RecoveryExecuteResponse,
    RecoveryPreviewCandidate,
} from '../api/apiRequests';

interface RecoverySelection {
    selected: boolean;
    targetEmail: string;
    candidate: RecoveryPreviewCandidate;
}

/**
 * 数据恢复弹窗：两阶段流程
 * scan -> preview -> 用户选择/编辑邮箱 -> execute -> 生成恢复报告
 */
export class RecoverAccountModal extends Modal {
    plugin: CloudStoragePlugin;
    resolve: (value: boolean) => void;
    reject: () => void;

    private statusEl: HTMLElement;
    private buttonContainer: HTMLElement;
    private candidateContainer: HTMLElement;
    private startBtn: ButtonComponent;
    private executeBtn: ButtonComponent | null = null;

    private previewId: string | null = null;
    private selections = new Map<string, RecoverySelection>();
    private settled = false;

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
        contentEl.empty();

        // 标题：去掉 (v7)
        contentEl.createEl('h2', { text: 'Data Recovery' });
        // 描述：面向用户的专业说明
        contentEl.createEl('p', {
            text: 'This tool scans your vault for existing OBCS cloud links and helps restore access to your files. The process is safe and will not modify your current vault files.',
            cls: 'custom-setting-item-description'
        });

        this.statusEl = contentEl.createEl('p', {
            text: 'Click the button below to start scanning your vault.',
            cls: 'recovery-status-text'
        });

        this.candidateContainer = contentEl.createDiv({ cls: 'recovery-candidate-container' });
        this.buttonContainer = contentEl.createDiv({ cls: 'custom-modal-button-container' });

        this.startBtn = new ButtonComponent(this.buttonContainer);
        this.startBtn
            .setButtonText('Start Scanning')
            .setCta()
            .onClick(() => this.startPreview());
    }

    private setStatus(text: string) {
        this.statusEl.setText(text);
    }

    private settle(result: boolean) {
        if (this.settled) return;
        this.settled = true;
        this.resolve(result);
    }

    /**
     * 将候选状态码转为用户可读文本
     */
    private getStatusText(status: string): string {
        switch (status) {
            case 'ELIGIBLE': return 'Ready to recover';
            case 'ALREADY_RECOVERED': return 'Already recovered';
            case 'VERIFY_FAILED': return 'Verification failed';
            case 'VERIFY_FAILED_NO_RELEVANT_LINKS': return 'No matching links found';
            case 'TOO_MANY_FILES': return 'Too many files to recover';
            default: return status;
        }
    }

    /**
     * 扫描 vault 并获取预览结果
     */
    private async startPreview() {
        this.startBtn.setDisabled(true);
        this.candidateContainer.empty();
        this.selections.clear();
        this.previewId = null;

        try {
            this.setStatus('Scanning your vault for cloud links...');
            const scanResult = await scanVaultForObcsLinks(this.app);

            if (scanResult.folder_ids.length === 0 || scanResult.links.length === 0) {
                this.setStatus('No OBCS cloud links were found in your vault. Recovery requires at least one cloud link to proceed.');
                this.startBtn.setDisabled(false);
                return;
            }

            this.setStatus(`Analyzing ${scanResult.folder_ids.length} data source(s), please wait...`);
            const preview = await recoveryPreview(scanResult.folder_ids, scanResult.links);
            if (!preview) {
                this.setStatus('Unable to connect to the server. Please check your network and try again.');
                this.startBtn.setDisabled(false);
                return;
            }

            if (preview.error_code !== 0 || !preview.preview_id || !preview.candidates) {
                this.setStatus(`Scan failed: ${preview.error_message ?? `error code ${preview.error_code}`}`);
                this.startBtn.setDisabled(false);
                return;
            }

            this.previewId = preview.preview_id;
            this.renderCandidates(preview.candidates);
            this.setStatus(
                `Found ${preview.candidates.length} account(s). Please review the results below and start recovery when ready.`
            );
            // 扫描成功后隐藏扫描按钮，不再需要重新扫描
            this.startBtn.buttonEl.style.display = 'none';
        } catch (error: any) {
            console.error('Recovery preview error:', error);
            this.setStatus(`An error occurred: ${error?.message ?? error}`);
            this.startBtn.setDisabled(false);
        }
    }

    /**
     * 渲染候选账户列表
     */
    private renderCandidates(candidates: RecoveryPreviewCandidate[]) {
        this.candidateContainer.empty();

        // 操作说明：解释 toggle 和邮箱的含义
        this.candidateContainer.createEl('p', {
            text: 'Below are the accounts found from your vault links. Use the toggle to select which accounts to recover. The email on the right is the target account where your data will be restored — you can modify it if needed.',
            cls: 'custom-setting-item-description'
        });

        for (const candidate of candidates) {
            const isEligible = candidate.status === 'ELIGIBLE';
            const statusText = this.getStatusText(candidate.status);

            this.selections.set(candidate.candidate_id, {
                selected: isEligible,
                targetEmail: candidate.default_email,
                candidate,
            });

            // 名称：显示邮箱（用户可识别），而非 folder_id
            const displayName = candidate.default_email || `Account ${candidate.candidate_id.slice(0, 8)}`;

            new Setting(this.candidateContainer)
                .setName(displayName)
                .setDesc(
                    `${statusText} | Found ${candidate.total_s3_files} files`
                )
                .addToggle(toggle => {
                    toggle
                        .setValue(isEligible)
                        .setDisabled(!isEligible)
                        .setTooltip(isEligible ? 'Toggle ON to include in recovery' : `Cannot recover: ${statusText}`)
                        .onChange(value => {
                            const current = this.selections.get(candidate.candidate_id);
                            if (!current) return;
                            current.selected = value;
                        });
                })
                .addText(text => {
                    text
                        .setPlaceholder('Target email for recovery')
                        .setValue(candidate.default_email)
                        .setDisabled(!isEligible)
                        .onChange(value => {
                            const current = this.selections.get(candidate.candidate_id);
                            if (!current) return;
                            current.targetEmail = value.trim();
                        });
                });
        }

        // 添加执行恢复按钮
        if (!this.executeBtn) {
            this.executeBtn = new ButtonComponent(this.buttonContainer);
            this.executeBtn
                .setButtonText('Start Recovery')
                .setCta()
                .onClick(() => this.executeRecovery());
        }
    }

    /**
     * 执行数据恢复
     */
    private async executeRecovery() {
        if (!this.previewId) {
            this.setStatus('Please scan your vault first before starting recovery.');
            return;
        }

        // 收集用户选择的候选项
        const recoveries = [] as Array<{ candidate_id: string; target_email: string }>;
        for (const [candidateId, selection] of this.selections) {
            if (!selection.selected) continue;
            if (!validateEmail(selection.targetEmail)) {
                this.setStatus(`Invalid email address: ${selection.targetEmail}. Please correct it and try again.`);
                return;
            }
            recoveries.push({ candidate_id: candidateId, target_email: selection.targetEmail });
        }

        if (recoveries.length === 0) {
            this.setStatus('Please select at least one account to recover.');
            return;
        }

        this.executeBtn?.setDisabled(true);

        try {
            this.setStatus(`Recovering data for ${recoveries.length} account(s), this may take a moment...`);
            const executeResp = await recoveryExecute(this.previewId, recoveries);
            if (!executeResp) {
                this.setStatus('Unable to connect to the server. Please check your network and try again.');
                return;
            }

            const summary = executeResp.summary;
            const successCount = summary?.total_success ?? 0;
            const failedCount = summary?.total_failed ?? 0;
            const skippedCount = summary?.total_skipped ?? 0;

            // 生成恢复报告
            const reportFile = await this.writeRecoveryReport(executeResp);
            if (reportFile) {
                this.showReportSavedModal(reportFile);
            }

            // 恢复成功后更新本地设置
            if (successCount > 0 && executeResp.results) {
                const firstSuccess = executeResp.results.find(r => r.status === 'SUCCESS');
                if (firstSuccess) {
                    this.plugin.settings.userInfo.email = firstSuccess.target_email;
                    this.plugin.settings.userInfo.access_token = null;
                    this.plugin.settings.userInfo.refresh_token = null;
                    await this.plugin.saveSettings();
                }
            }

            this.setStatus(`Recovery complete: ${successCount} succeeded, ${failedCount} failed, ${skippedCount} skipped.`);

            if (successCount > 0) {
                popNotice(true, `Recovery complete! ${successCount} account(s) recovered successfully.`);
                this.settle(true);
                this.close();
            }
        } catch (error: any) {
            console.error('Recovery execute error:', error);
            this.setStatus(`Recovery failed: ${error?.message ?? error}`);
        } finally {
            this.executeBtn?.setDisabled(false);
        }
    }

    /**
     * 生成恢复报告文件
     */
    private async writeRecoveryReport(executeResp: RecoveryExecuteResponse): Promise<TFile | null> {
        const now = new Date();
        const stamp = now
            .toISOString()
            .replace(/[-:]/g, '')
            .replace(/\..+/, '')
            .replace('T', '-');

        const summary = executeResp.summary;
        const results = executeResp.results ?? [];

        const lines: string[] = [];
        lines.push('# OBCS Recovery Report');
        lines.push('');
        lines.push('> **IMPORTANT: This report contains sensitive information (passwords). Please delete it after reading.**');
        lines.push('');
        lines.push(`- Generated: ${now.toISOString()}`);
        lines.push(`- Preview ID: ${executeResp.preview_id ?? 'N/A'}`);
        lines.push(`- Overall Error Code: ${executeResp.error_code}`);
        lines.push(`- Total Requested: ${summary?.total_requested ?? 0}`);
        lines.push(`- Total Success: ${summary?.total_success ?? 0}`);
        lines.push(`- Total Failed: ${summary?.total_failed ?? 0}`);
        lines.push(`- Total Skipped: ${summary?.total_skipped ?? 0}`);
        lines.push('');
        lines.push('## Account Results');
        lines.push('');

        for (const row of results) {
            lines.push(`### ${row.target_email} (${row.status})`);
            lines.push(`- folder_id: ${row.folder_id}`);
            lines.push(`- error_code: ${row.error_code}`);
            lines.push(`- recovered_files: ${row.recovered_files}`);
            lines.push(`- password_mode: ${row.password_mode}`);
            if (row.password_mode === 'DEFAULT_DM_PASSWORD') {
                lines.push(`- default_password: ${DEFAULT_PASSWORD} (Please change password/email after login)`);
            } else {
                lines.push(`- reset_email_sent: ${row.reset_email_sent ? 'yes' : 'no'}`);
                lines.push('- next_step: Use password reset email link to set your password, then login.');
            }
            if (row.error_message) {
                lines.push(`- error_message: ${row.error_message}`);
            }
            lines.push('');
        }

        const base = `OBCS-Recovery-Report-${stamp}`;
        let path = `${base}.md`;
        let suffix = 1;
        while (this.app.vault.getAbstractFileByPath(path)) {
            path = `${base}-${suffix}.md`;
            suffix += 1;
        }

        return await this.app.vault.create(path, lines.join('\n'));
    }

    /**
     * 显示报告保存成功弹窗
     */
    private showReportSavedModal(file: TFile) {
        const adapter: any = this.app.vault.adapter as any;
        const basePath = typeof adapter?.getBasePath === 'function' ? adapter.getBasePath() : '';
        const absolutePath = basePath ? `${basePath}/${file.path}` : file.path;

        const modal = new Modal(this.app);
        modal.onOpen = () => {
            const { contentEl } = modal;
            contentEl.createEl('h3', { text: 'Recovery Report Saved' });
            contentEl.createEl('p', { text: absolutePath });

            const container = contentEl.createDiv({ cls: 'custom-modal-button-container' });
            new ButtonComponent(container)
                .setButtonText('Open report')
                .setCta()
                .onClick(async () => {
                    await this.app.workspace.getLeaf(true).openFile(file);
                    modal.close();
                });
            new ButtonComponent(container)
                .setButtonText('Close')
                .onClick(() => modal.close());
        };
        modal.open();
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        this.settle(false);
    }
}
