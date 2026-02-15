import { App } from 'obsidian';

/** 恢复链接数据结构 */
export interface RecoveryLink {
    file_name: string;
    code: string;              // 10位hex
    link_type: 'public' | 'private';
    folder_id: string;         // 8位hex，链接所属的 folder_id
}

/** 扫描结果数据结构 */
export interface ScanResult {
    links: RecoveryLink[];
    folder_ids: string[];      // 提取到的 folder_id 列表（按关联链接数降序排列，空数组=未找到）
    scanned_files: number;     // 扫描的 md 文件数
    total_links: number;       // 发现的链接总数（含重复）
}

/**
 * 扫描 Vault 中所有 Markdown 文件，提取 OBCS 云存储链接。
 * 同时匹配 /public/ 和 /private/ 链接，按 file_name 去重。
 * 支持多 folder_id：收集所有 folder_id 并按关联链接数降序排列。
 */
export async function scanVaultForObcsLinks(app: App): Promise<ScanResult> {
    const files = app.vault.getMarkdownFiles();
    const linkMap = new Map<string, RecoveryLink>();
    // 记录每个 folder_id 关联的链接数（用于排序）
    const folderIdCountMap = new Map<string, number>();
    let totalLinks = 0;

    // 同时匹配 /public/ 和 /private/ 链接
    // 注意：不排除 ) 字符，因为文件名可能包含合法括号如 (1)
    // 改用括号平衡算法处理 Markdown 链接语法 [text](url) 中的尾部 )
    const regex = new RegExp(
        'https?://link\\.obcs\\.top/(public|private)/([a-f0-9]{8})/([a-f0-9]{10})/([^\\s\\]"\']+)',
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

            // 括号平衡处理：去掉末尾多余的 )（Markdown [text](url) 语法的闭括号）
            // 文件名如 file_(1)_rest.gif 中的括号是配对的，不会被误删
            let rawFileName = match[4];
            let openCount = 0;
            let closeCount = 0;
            for (const ch of rawFileName) {
                if (ch === '(') openCount++;
                else if (ch === ')') closeCount++;
            }
            while (closeCount > openCount && rawFileName.endsWith(')')) {
                rawFileName = rawFileName.slice(0, -1);
                closeCount--;
            }

            const file_name = decodeURIComponent(rawFileName);

            // 收集 folder_id 及其关联链接数
            folderIdCountMap.set(folder_id, (folderIdCountMap.get(folder_id) || 0) + 1);

            // 按 folder_id + file_name 去重，避免多账号同名文件互相覆盖
            const dedupeKey = `${folder_id}::${file_name}`;
            if (!linkMap.has(dedupeKey)) {
                linkMap.set(dedupeKey, { file_name, code, link_type, folder_id });
            }
        }
    }

    const links = Array.from(linkMap.values());

    // 按关联链接数降序排列 folder_id（出现频率最高的优先）
    const folder_ids = Array.from(folderIdCountMap.entries())
        .sort((a, b) => b[1] - a[1])
        .map(entry => entry[0]);

    if (folder_ids.length > 1) {
        console.info(`Recovery scan: found ${folder_ids.length} different folder_ids, will try all of them`);
    }

    console.info(`Recovery scan complete: ${files.length} files scanned, ${totalLinks} links found, ${links.length} unique files, ${folder_ids.length} folder_ids`);

    return {
        links,
        folder_ids,
        scanned_files: files.length,
        total_links: totalLinks
    };
}
