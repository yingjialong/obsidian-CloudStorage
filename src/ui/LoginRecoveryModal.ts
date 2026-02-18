import { App, ButtonComponent, Modal } from 'obsidian';
import CloudStoragePlugin from '../main';
import { RecoverAccountModal } from './RecoverAccountModal';

/**
 * 登录触发的恢复弹窗（v7）。
 * 复用 RecoverAccountModal 的两阶段批量恢复能力。
 */
export class LoginRecoveryModal extends Modal {
    plugin: CloudStoragePlugin;
    email: string;
    resolve: (result: 'recovered' | 'register' | 'cancelled') => void;

    private settled = false;
    private statusEl: HTMLElement;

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

    private settle(result: 'recovered' | 'register' | 'cancelled') {
        if (this.settled) return;
        this.settled = true;
        this.resolve(result);
    }

    onOpen() {
        const { contentEl } = this;

        contentEl.createEl('h2', { text: 'Account Recovery' });
        contentEl.createEl('p', {
            text: `No account found for "${this.email}". If you have used OBCS before, you can try recovering your data. Otherwise, you can register as a new account.`
        });

        this.statusEl = contentEl.createEl('p', {
            text: 'Please select an option below.',
            cls: 'recovery-status-text'
        });

        const buttonContainer = contentEl.createDiv({ cls: 'custom-modal-button-container' });

        new ButtonComponent(buttonContainer)
            .setButtonText('Recover my data')
            .setCta()
            .onClick(async () => {
                this.statusEl.setText('Opening recovery tool...');
                const recovered = await new Promise<boolean>((resolve, reject) => {
                    const modal = new RecoverAccountModal(this.app, this.plugin, resolve, reject);
                    modal.open();
                });
                if (recovered) {
                    this.settle('recovered');
                    this.close();
                } else {
                    this.statusEl.setText('Recovery did not find matching data. You can register as a new account.');
                }
            });

        new ButtonComponent(buttonContainer)
            .setButtonText('Register new account')
            .onClick(() => {
                this.settle('register');
                this.close();
            });

        new ButtonComponent(buttonContainer)
            .setButtonText('Cancel')
            .onClick(() => {
                this.settle('cancelled');
                this.close();
            });
    }

    onClose() {
        const { contentEl } = this;
        contentEl.empty();
        this.settle('cancelled');
    }
}
