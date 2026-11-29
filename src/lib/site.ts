export const base = import.meta.env.BASE_URL;

export const docsBase = 'https://sfqy211.github.io/LiveLoom/docs/';
export const githubBase = 'https://github.com/sfqy211';
export const deskradioReleases = `${githubBase}/DeskRadio/releases/latest`;

export const nav = [
  {label: 'LiveLoom Web', href: 'web/'},
  {label: 'DeskRadio', href: 'deskradio/'},
  {label: 'DanmakuKit', href: 'danmaku-kit/'},
];

export type Product = {
  name: string;
  chinese: string;
  tag: string;
  status: '可用' | '建设中' | '重构中' | '规划中';
  description: string;
  href: string;
  icon: 'radio' | 'loom' | 'record' | 'cube';
};

export const products: Product[] = [
  {
    name: 'LiveLoom Web',
    chinese: '织幕',
    tag: '主产品 · 网页平台',
    status: '重构中',
    description:
      '当前版本为 Vue 3 + .NET 10，负责录制、归档、检索与统计；React + Rust 重构进行中。',
    href: 'web/',
    icon: 'loom',
  },
  {
    name: 'DeskRadio',
    chinese: '工位电台',
    tag: '客户端产品',
    status: '可用',
    description:
      '把直播间收进桌面小窗：弹幕、直播音频、实时字幕与视频播放，全部留在本地。',
    href: 'deskradio/',
    icon: 'radio',
  },
  {
    name: 'DanmakuKit',
    chinese: '共享内核',
    tag: '公共仓库',
    status: '可用',
    description:
      '协议解析、事件模型、React 弹幕组件与共享契约，三个项目共用一份实现。',
    href: 'danmaku-kit/',
    icon: 'cube',
  },
];
