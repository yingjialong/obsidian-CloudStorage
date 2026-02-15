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
            text: `No account found for ${this.email}. You can run batch recovery or register as a new user.`
        });

        this.statusEl = contentEl.createEl('p', {
            text: 'Choose an action.',
            cls: 'recovery-status-text'
        });

        const buttonContainer = contentEl.createDiv({ cls: 'custom-modal-button-container' });

        new ButtonComponent(buttonContainer)
            .setButtonText('Start recovery')
            .setCta()
            .onClick(async () => {
                this.statusEl.setText('Opening recovery workflow...');
                const recovered = await new Promise<boolean>((resolve, reject) => {
                    const modal = new RecoverAccountModal(this.app, this.plugin, resolve, reject);
                    modal.open();
                });
                if (recovered) {
                    this.settle('recovered');
                    this.close();
                } else {
                    this.statusEl.setText('No account recovered. You can register as a new user.');
                }
            });

        new ButtonComponent(buttonContainer)
            .setButtonText('Register as new user')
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
