import { CloudStorageSettings } from "./types";

declare const __OBCS_SERVICE_ENV__: "production" | "development" | undefined;

export const VERSION = "1.6.34";
// Configuration
export const PART_MAX_RETRIES = 3;
export const DEFAULT_MAX_UPLOAD_SIZE = 5 * 1024 * 1024;
export const DEFAULT_MAX_UPLOAD_SIZE_AUTO = 20;
export const DEFAULT_PASSWORD = "Obcs_88py";

export type ServiceEnvironment = "production" | "development";

/**
 * 生产环境固定地址。
 * 说明：保留常量名，兼容历史引用。
 */
export const LINK_BASE_URL = "https://link.obcs.top";
export const USER_MANAGER_BASE_URL = "https://obcs-api.obcs.top/api";
export const PAYMENT_BASE_URL = "https://pay.obcs.top";
export const OBJECTS_MANAGER_BASE_URL = "https://files.obcs.top";

/**
 * 开发环境默认地址。
 */
export const DEV_LINK_BASE_URL = "http://127.0.0.1:5002";
export const DEV_USER_MANAGER_BASE_URL = "http://127.0.0.1:5001/api";
export const DEV_PAYMENT_BASE_URL = "http://127.0.0.1:5500/payCheckout/index-new.html";
export const DEV_OBJECTS_MANAGER_BASE_URL = "http://127.0.0.1:5500/objectsManager/index.html";

/**
 * 构建时注入服务环境。
 * 优先读取 __OBCS_SERVICE_ENV__（由 esbuild define 注入），异常值回退到 production。
 */
export const SERVICE_ENV: ServiceEnvironment =
    __OBCS_SERVICE_ENV__ === "development" ? "development" : "production";

/**
 * 对外暴露的服务地址结构。
 */
export interface ObcsServiceEndpoints {
    env: ServiceEnvironment;
    linkBaseUrl: string;
    userManagerBaseUrl: string;
    paymentBaseUrl: string;
    objectsManagerBaseUrl: string;
}

/**
 * 获取当前构建环境下的服务地址。
 */
export function getObcsServiceEndpoints(): ObcsServiceEndpoints {
    if (SERVICE_ENV === "development") {
        return {
            env: "development",
            linkBaseUrl: DEV_LINK_BASE_URL,
            userManagerBaseUrl: DEV_USER_MANAGER_BASE_URL,
            paymentBaseUrl: DEV_PAYMENT_BASE_URL,
            objectsManagerBaseUrl: DEV_OBJECTS_MANAGER_BASE_URL
        };
    }
    return {
        env: "production",
        linkBaseUrl: LINK_BASE_URL,
        userManagerBaseUrl: USER_MANAGER_BASE_URL,
        paymentBaseUrl: PAYMENT_BASE_URL,
        objectsManagerBaseUrl: OBJECTS_MANAGER_BASE_URL
    };
}

/**
 * 获取主 API 地址。
 */
export function getUserManagerBaseUrl(): string {
    return getObcsServiceEndpoints().userManagerBaseUrl;
}

/**
 * 获取文件链接基址。
 */
export function getLinkBaseUrl(): string {
    return getObcsServiceEndpoints().linkBaseUrl;
}

/**
 * 获取支付页地址。
 */
export function getPaymentBaseUrl(): string {
    return getObcsServiceEndpoints().paymentBaseUrl;
}

/**
 * 获取文件管理页地址。
 */
export function getObjectsManagerBaseUrl(): string {
    return getObcsServiceEndpoints().objectsManagerBaseUrl;
}

export const DEFAULT_SETTINGS: CloudStorageSettings = {
    monitoredFolders: [],
    userInfo: {
        email: '',
        access_token: null,
        refresh_token: null
    },
    filterMode: 'blacklist',
    fileExtensions: "",
    maxFileSize: undefined,
    renameFilesInCloud: false,
    storageType: 'plugin',
    customS3Endpoint: "",
    customS3Region: "",
    customS3AccessKey: "",
    customS3SecretKey: "",
    customS3Bucket: "",
    customS3BaseUrl: "",
    localFileHandling: 'recycle',
    customMoveFolder: 'Uploaded_Attachments',
    safetyLink: false,
    autoUpload: true,
    autoMaxFileSize: DEFAULT_MAX_UPLOAD_SIZE_AUTO,
    noticeFlag: false,
    selectedRegion: null,
    uuid: '',
    accountStatus: null,
    monitorSubfolders: false
};
