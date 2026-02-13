import { App } from 'obsidian';

/** 恢复链接数据结构 */
export interface RecoveryLink {
    file_name: string;
    code: string;              // 10位hex
    link_type: 'public' | 'private';
}

/** 扫描结果数据结构 */
export interface ScanResult {
    links: RecoveryLink[];
    folder_id: string | null;  // 提取到的 folder_id（8位hex），多个时为 null
    scanned_files: number;     // 扫描的 md 文件数
    total_links: number;       // 发现的链接总数（含重复）
}

/**
 * 扫描 Vault 中所有 Markdown 文件，提取 OBCS 云存储链接。
 * 同时匹配 /public/ 和 /private/ 链接，按 file_name 去重。
 */
export async function scanVaultForObcsLinks(app: App): Promise<ScanResult> {
    const files = app.vault.getMarkdownFiles();
    const linkMap = new Map<string, RecoveryLink>();
    const folderIdSet = new Set<string>();
    let totalLinks = 0;

    // 同时匹配 /public/ 和 /private/ 链接
    const regex = new RegExp(
        'https?://link\\.obcs\\.top/(public|private)/([a-f0-9]{8})/([a-f0-9]{10})/([^\\s)\\]"\']+)',
        'g'
    );

    for (const file of files) {
        const content = await app.vault.read(file);
        regex.lastIndex = 0;  // 重置正则状态
        let match;
        while ((match = regex.exec(content)) !== null) {
            totalLinks++;
            const link_type = match[1] as 'public' | 'private';
            const folder_id = match[2];
            const code = match[3];
            const file_name = decodeURIComponent(match[4]);

            // 收集 folder_id
            folderIdSet.add(folder_id);

            // 按 file_name 去重，保留第一个匹配
            if (!linkMap.has(file_name)) {
                linkMap.set(file_name, { file_name, code, link_type });
            }
        }
    }

    const links = Array.from(linkMap.values());

    // 确定 folder_id：正常情况下只有一个
    let folder_id: string | null = null;
    if (folderIdSet.size === 1) {
        folder_id = Array.from(folderIdSet)[0];
    } else if (folderIdSet.size > 1) {
        // 多个 folder_id：中止自助恢复，避免误恢复到错误数据
        console.warn(`Recovery scan: found ${folderIdSet.size} different folder_ids, cannot auto-recover`);
        folder_id = null;
    }

    console.info(`Recovery scan complete: ${files.length} files scanned, ${totalLinks} links found, ${links.length} unique files`);

    return {
        links,
        folder_id,
        scanned_files: files.length,
        total_links: totalLinks
    };
}
