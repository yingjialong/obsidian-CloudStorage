import { App, ButtonComponent, Modal, Setting, TFile } from 'obsidian';
import CloudStoragePlugin from '../main';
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
 * v7 恢复弹窗：两阶段流程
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

        contentEl.createEl('h2', { text: 'Batch Data Recovery (v7)' });
        contentEl.createEl('p', {
            text: 'This process scans your vault links, previews recoverable accounts, lets you edit target emails, then executes recovery account-by-account.',
            cls: 'custom-setting-item-description'
        });

        this.statusEl = contentEl.createEl('p', {
            text: 'Click "Scan and Preview" to begin.',
            cls: 'recovery-status-text'
        });

        this.candidateContainer = contentEl.createDiv({ cls: 'recovery-candidate-container' });
        this.buttonContainer = contentEl.createDiv({ cls: 'custom-modal-button-container' });

        this.startBtn = new ButtonComponent(this.buttonContainer);
        this.startBtn
            .setButtonText('Scan and Preview')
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

    private async startPreview() {
        this.startBtn.setDisabled(true);
        this.candidateContainer.empty();
        this.selections.clear();
        this.previewId = null;

        try {
            this.setStatus('Scanning vault for OBCS links...');
            const scanResult = await scanVaultForObcsLinks(this.app);

            if (scanResult.folder_ids.length === 0 || scanResult.links.length === 0) {
                this.setStatus('No valid OBCS links found. Cannot perform self-service recovery.');
                this.startBtn.setDisabled(false);
                return;
            }

            this.setStatus(`Previewing candidates from ${scanResult.folder_ids.length} folder_id(s)...`);
            const preview = await recoveryPreview(scanResult.folder_ids, scanResult.links);
            if (!preview) {
                this.setStatus('Preview request failed: no response.');
                this.startBtn.setDisabled(false);
                return;
            }

            if (preview.error_code !== 0 || !preview.preview_id || !preview.candidates) {
                this.setStatus(`Preview failed: ${preview.error_message ?? `error_code=${preview.error_code}`}`);
                this.startBtn.setDisabled(false);
                return;
            }

            this.previewId = preview.preview_id;
            this.renderCandidates(preview.candidates);
            this.setStatus(
                `Preview ready: ${preview.candidates.length} candidate(s), expires in ${preview.expires_in ?? 0}s.`
            );
        } catch (error: any) {
            console.error('Recovery preview error:', error);
            this.setStatus(`Preview error: ${error?.message ?? error}`);
        } finally {
            this.startBtn.setDisabled(false);
        }
    }

    private renderCandidates(candidates: RecoveryPreviewCandidate[]) {
        this.candidateContainer.empty();

        for (const candidate of candidates) {
            const isEligible = candidate.status === 'ELIGIBLE';

            this.selections.set(candidate.candidate_id, {
                selected: isEligible,
                targetEmail: candidate.default_email,
                candidate,
            });

            new Setting(this.candidateContainer)
                .setName(`${candidate.folder_id} · ${candidate.status}`)
                .setDesc(
                    `folder=${candidate.folder_name} | matched=${candidate.matched_links}/${candidate.relevant_links} | files=${candidate.total_s3_files}`
                )
                .addToggle(toggle => {
                    toggle
                        .setValue(isEligible)
                        .setDisabled(!isEligible)
                        .onChange(value => {
                            const current = this.selections.get(candidate.candidate_id);
                            if (!current) return;
                            current.selected = value;
                        });
                })
                .addText(text => {
                    text
                        .setPlaceholder('target email')
                        .setValue(candidate.default_email)
                        .setDisabled(!isEligible)
                        .onChange(value => {
                            const current = this.selections.get(candidate.candidate_id);
                            if (!current) return;
                            current.targetEmail = value.trim();
                        });
                });
        }

        if (!this.executeBtn) {
            this.executeBtn = new ButtonComponent(this.buttonContainer);
            this.executeBtn
                .setButtonText('Execute Recovery')
                .setCta()
                .onClick(() => this.executeRecovery());
        }
    }

    private async executeRecovery() {
        if (!this.previewId) {
            this.setStatus('No preview_id found. Please run preview first.');
            return;
        }

        const recoveries = [] as Array<{ candidate_id: string; target_email: string }>;
        for (const [candidateId, selection] of this.selections) {
            if (!selection.selected) continue;
            if (!validateEmail(selection.targetEmail)) {
                this.setStatus(`Invalid email: ${selection.targetEmail}`);
                return;
            }
            recoveries.push({ candidate_id: candidateId, target_email: selection.targetEmail });
        }

        if (recoveries.length === 0) {
            this.setStatus('Please select at least one eligible candidate.');
            return;
        }

        this.startBtn.setDisabled(true);
        this.executeBtn?.setDisabled(true);

        try {
            this.setStatus(`Executing recovery for ${recoveries.length} candidate(s)...`);
            const executeResp = await recoveryExecute(this.previewId, recoveries);
            if (!executeResp) {
                this.setStatus('Execute request failed: no response.');
                return;
            }

            const summary = executeResp.summary;
            const successCount = summary?.total_success ?? 0;
            const failedCount = summary?.total_failed ?? 0;
            const skippedCount = summary?.total_skipped ?? 0;

            const reportFile = await this.writeRecoveryReport(executeResp);
            if (reportFile) {
                this.showReportSavedModal(reportFile);
            }

            if (successCount > 0 && executeResp.results) {
                const firstSuccess = executeResp.results.find(r => r.status === 'SUCCESS');
                if (firstSuccess) {
                    this.plugin.settings.userInfo.email = firstSuccess.target_email;
                    this.plugin.settings.userInfo.access_token = null;
                    this.plugin.settings.userInfo.refresh_token = null;
                    await this.plugin.saveSettings();
                }
            }

            this.setStatus(`Recovery finished: success=${successCount}, failed=${failedCount}, skipped=${skippedCount}.`);

            if (successCount > 0) {
                popNotice(true, `Recovery completed. Success=${successCount}, Failed=${failedCount}, Skipped=${skippedCount}`);
                this.settle(true);
                this.close();
            }
        } catch (error: any) {
            console.error('Recovery execute error:', error);
            this.setStatus(`Execute error: ${error?.message ?? error}`);
        } finally {
            this.startBtn.setDisabled(false);
            this.executeBtn?.setDisabled(false);
        }
    }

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
                lines.push(`- default_password: ${'Obcs_88py'} (Please change password/email after login)`);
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

    private showReportSavedModal(file: TFile) {
        const adapter: any = this.app.vault.adapter as any;
        const basePath = typeof adapter?.getBasePath === 'function' ? adapter.getBasePath() : '';
        const absolutePath = basePath ? `${basePath}/${file.path}` : file.path;

        const modal = new Modal(this.app);
        modal.onOpen = () => {
            const { contentEl } = modal;
            contentEl.createEl('h3', { text: 'Recovery report created' });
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
