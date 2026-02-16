import { Platform, requestUrl } from "obsidian";
import { getUserManagerBaseUrl, VERSION } from "../constants";
import CloudStoragePlugin from "../main";
import { handleResponse, popNotice, safeGetSettingsValue } from "../utils/common";
import { RecoveryLink } from '../recovery/scanVaultLinks';

/** 恢复 API 响应结构 */
export interface RecoveryResponse {
    error_code: number;
    access_token?: string;
    refresh_token?: string;
    email?: string;
    recovered_files?: number;
    matched_links?: number;
    total_s3_files?: number;
    error_message?: string;
    password_reset_sent?: boolean;  // 恢复后是否已发送密码重置链接
}

export interface RecoveryPreviewCandidate {
    candidate_id: string;
    folder_id: string;
    folder_name: string;
    region: string;
    total_s3_files: number;
    matched_links: number;
    relevant_links: number;
    default_email: string;
    email_guess_confidence: 'high' | 'low';
    status: 'ELIGIBLE' | 'ALREADY_RECOVERED' | 'TOO_MANY_FILES' | 'VERIFY_FAILED' | 'VERIFY_FAILED_NO_RELEVANT_LINKS';
    password_mode_default: 'DEFAULT_DM_PASSWORD' | 'RESET_EMAIL_LINK';
}

export interface RecoveryPreviewResponse {
    error_code: number;
    error_message?: string;
    preview_id?: string;
    expires_in?: number;
    candidates?: RecoveryPreviewCandidate[];
}

export interface RecoveryExecuteItem {
    candidate_id: string;
    target_email: string;
}

export interface RecoveryExecuteResult {
    candidate_id: string;
    folder_id: string;
    target_email: string;
    status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
    error_code: number;
    error_message?: string;
    recovered_files: number;
    password_mode: 'DEFAULT_DM_PASSWORD' | 'RESET_EMAIL_LINK';
    reset_email_sent: boolean;
}

export interface RecoveryExecuteSummary {
    total_requested: number;
    total_success: number;
    total_failed: number;
    total_skipped: number;
}

export interface RecoveryExecuteResponse {
    error_code: number;
    error_message?: string;
    preview_id?: string;
    results?: RecoveryExecuteResult[];
    summary?: RecoveryExecuteSummary;
}

export async function apiRequestByAccessToken(plugin: CloudStoragePlugin, method: string, url: string, data: any, token: string | null = null, type: string = 'json') {
    try {
        const response = await requestUrl({
            url: url,
            method: method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token ?? plugin.settings.userInfo.access_token}`
            },
            body: JSON.stringify(data)
        });
        if (response.status === 200 && type == 'stream') {
            return response
        }
        else if (response.status === 200 && response.json.detail.error_code === 0) {
            console.debug('apiRequestByAccessToken:', response);
            return response.json.detail;
        } else if (response.status === 200 && response.json.detail.error_code === 6001) {
            const response2 = await refreshAccessToken(plugin);
            if (response2) {
                const response3 = await requestUrl({
                    url: url,
                    method: method,
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token ?? plugin.settings.userInfo.access_token}`
                    },
                    body: JSON.stringify(data)
                });
                if (response3.status === 200 && type == 'stream') {
                    return response3
                }
                else if (response3.status === 200 && response3.json.detail.error_code === 0) {
                    console.debug('apiRequestByAccessToken:', response3);
                    return response3.json.detail;
                }
                else if (response3.status === 200 && response3.json.error_code === 0) {
                    return response3.json;
                } else if (response3.status === 200 && response3.json.error_code === 6001) {
                    // Invalid access token, please relogin
                    popNotice(true, 'Error: Invalid access token. Please log in again.');
                    return null;
                } else if (response3.status === 200 && response3.json.error_code === 7003) {
                    popNotice(true, response3.json.error_message);
                    return response3.json;
                } else if (response3.status === 200 && response3.json.error_code === 7002) {
                    popNotice(true, response3.json.error_message);
                    return response3.json;
                }
                else {
                    handleResponse(response3.json.detail);
                    return null;
                }
            }
            else {
                popNotice(true, 'Error: Invalid access token. Please log in again.');
                return null;
            }

        } else if (response.status === 200 && response.json.detail.error_code === 7003) {
            popNotice(true, response.json.detail.error_message);
            return response.json.detail;
        } else if (response.status === 200 && response.json.detail.error_code === 7002) {
            popNotice(true, response.json.detail.error_message);
            return response.json.detail;
        }
        else {
            handleResponse(response.json.detail);
            return null;
        }
    } catch (error) {
        console.error('apiRequestByAccessToken Error:', error);
        throw new Error('apiRequestByAccessToken Error: ' + error);
    }
}

export async function apiRequestByRefreshToken(plugin: CloudStoragePlugin, method: string, url: string, data: any, type: string = 'json') {
    try {
        const response = await requestUrl({
            url: url,
            method: method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${plugin.settings.userInfo.refresh_token}`
            },
            body: JSON.stringify(data)
        });

        if (response.status === 200 && type == 'stream') {
            return response
        }
        else if (response.status === 200 && response.json.detail.error_code === 0) {
            console.debug('apiRequestByRefreshToken:', response);
            return response.json.detail;
        } else if (response.status === 200 && response.json.detail.error_code === 9009) {
            // 恢复模式：用户在DB中不存在，需要强制登出进入恢复流程
            console.info('RECOVERY_REQUIRED: user not found in DB, forcing logout');
            popNotice(true, 'Your account needs recovery. Please login and follow the recovery steps.');
            return null;
        } else if (response.status === 200 && response.json.detail.error_code === 6001) {
            // Invalid access token, please relogin
            popNotice(true, 'Error: Invalid access token. Please log in again.');
            return null;
        } else if (response.status === 200 && response.json.detail.error_code === 7003) {
            popNotice(true, response.json.detail.error_message);
            return response.json.detail;
        } else if (response.status === 200 && response.json.detail.error_code === 7002) {
            popNotice(true, response.json.detail.error_message);
            return response.json.detail;
        }
        else {
            handleResponse(response.json.detail);
            return null;
        }
    } catch (error) {
        console.error('apiRequestByRefreshToken Error:', error);
        throw new Error('apiRequestByRefreshToken Error: ' + error);
    }
}

export async function refreshAccessToken(plugin: CloudStoragePlugin) {
    try {
        const userManagerBaseUrl = getUserManagerBaseUrl();
        const response = await apiRequestByRefreshToken(
            plugin,
            "POST",
            `${userManagerBaseUrl}/refresh_access_token`,
            {}
        );

        if (response) {
            plugin.settings.userInfo.access_token = response.access_token;
            await plugin.saveSettings();
            console.info('Refresh access token success');
            return response.access_token;
        }
        // response 为 null 时可能是 RECOVERY_REQUIRED (9009)
        // apiRequestByRefreshToken 已显示通知，这里强制清除 token
        plugin.settings.userInfo.access_token = null;
        plugin.settings.userInfo.refresh_token = null;
        await plugin.saveSettings();
        return null;
    } catch (error) {
        console.error('getAccessToken', error);
        popNotice(true, 'Failed to get access token');
        return null;

    }
}

export async function getTempToken(plugin: CloudStoragePlugin, goal: string) {
    try {
        const userManagerBaseUrl = getUserManagerBaseUrl();
        const response = await requestUrl({
            url: `${userManagerBaseUrl}/get_temp_token`,
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${plugin.settings.userInfo.access_token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                "goal": goal
            })
        });

        if (response.status === 200 && response.json.detail.error_code === 0) {
            const data = await response.json.detail;
            return data.tmp_token;
        }
    } catch (error) {
        console.error('tmp_token', error);
        popNotice(true, 'Unable to obtain token');
        return null;

    }
}

export async function actionDone(plugin: CloudStoragePlugin, action: string, data: any = {}) {
    try {
        const userManagerBaseUrl = getUserManagerBaseUrl();
        const response = await requestUrl({
            url: `${userManagerBaseUrl}/action_done`,
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${plugin.settings.userInfo.access_token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                "email": plugin.settings.userInfo.email ?? "",
                "action": action,
                "version": VERSION,
                "platform": Platform,
                "uuid": plugin.settings.uuid ?? "",
                "settings": safeGetSettingsValue(plugin.settings),
                "data": data
            })
        });
    } catch (error) {
        return null;
    }
    return null;
}

export async function settingsSaveByRemote(plugin: CloudStoragePlugin, settings: any = {}) {
    try {
        const userManagerBaseUrl = getUserManagerBaseUrl();
        const response = await apiRequestByAccessToken(
            plugin,
            "POST",
            `${userManagerBaseUrl}/save_settings`,
            settings
        );
    } catch (error) {
        return null;
    }
    return null;
}

export async function recoveryPreview(
    folder_ids: string[],
    links: RecoveryLink[]
): Promise<RecoveryPreviewResponse | null> {
    const TIMEOUT_MS = 120000;  // 120s 超时（preview 涉及 S3 全量扫描）
    const userManagerBaseUrl = getUserManagerBaseUrl();

    const fetchPromise = requestUrl({
        url: `${userManagerBaseUrl}/recovery/preview`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_ids, links }),
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Preview request timed out (120s)')), TIMEOUT_MS);
    });

    const response = await Promise.race([fetchPromise, timeoutPromise]);
    return response.json?.detail ?? null;
}

export async function recoveryExecute(
    preview_id: string,
    recoveries: RecoveryExecuteItem[]
): Promise<RecoveryExecuteResponse | null> {
    const TIMEOUT_MS = 300000;  // 300s 超时（execute 涉及批量数据库写入 + 邮件发送）
    const userManagerBaseUrl = getUserManagerBaseUrl();

    const fetchPromise = requestUrl({
        url: `${userManagerBaseUrl}/recovery/execute`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preview_id, recoveries }),
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Execute request timed out (300s)')), TIMEOUT_MS);
    });

    const response = await Promise.race([fetchPromise, timeoutPromise]);
    return response.json?.detail ?? null;
}

/**
 * 调用灾难恢复 API，重建用户数据库记录。
 * 不使用 apiRequestByAccessToken（恢复时无 token），直接使用 requestUrl。
 * 通过 Promise.race 实现 300 秒超时（大账号恢复可能较慢）。
 *
 * @param email - 用户邮箱
 * @param password - SHA-256 hash（可选，为空则服务端生成随机密码并发重置链接）
 * @param folder_id - 单个 folder_id（向后兼容，可选）
 * @param folder_ids - 多个候选 folder_id（新增，可选）
 * @param links - 从 vault 扫描到的恢复链接
 */
export async function recoverAccount(
    email: string,
    password: string | null,          // SHA-256 hash（可选）
    folder_id: string | null,         // 向后兼容（可选）
    folder_ids: string[] | null,      // 多个候选（新增）
    links: RecoveryLink[]
): Promise<RecoveryResponse | null> {
    const TIMEOUT_MS = 300000;  // 300秒超时
    const userManagerBaseUrl = getUserManagerBaseUrl();

    // 构建请求体：仅传入有值的字段
    const body: Record<string, unknown> = { email, links };
    if (password) body.password = password;
    if (folder_ids && folder_ids.length > 0) {
        body.folder_ids = folder_ids;
    } else if (folder_id) {
        body.folder_id = folder_id;
    }

    const fetchPromise = requestUrl({
        url: `${userManagerBaseUrl}/recover_account`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Recovery request timed out (300s)')), TIMEOUT_MS);
    });

    const response = await Promise.race([fetchPromise, timeoutPromise]);
    return response.json?.detail ?? null;
}
