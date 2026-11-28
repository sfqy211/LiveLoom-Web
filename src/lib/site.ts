export const base = import.meta.env.BASE_URL;

export const docsBase = 'https://sfqy211.github.io/LiveLoom-Docs/';
export const githubBase = 'https://github.com/sfqy211';
export const deskradioReleases = `${githubBase}/DeskRadio/releases/latest`;

export const nav = [
  {label: 'DeskRadio', href: 'deskradio/'},
  {label: 'LiveLoom Web', href: 'web/'},
  {label: 'Recorder', href: 'recorder/'},
  {label: 'DanmakuKit', href: 'danmaku-kit/'},
];

export type Product = {
  name: string;
  chinese: string;
  tag: string;
  status: '可用' | '建设中' | '规划中';
  description: string;
  href: string;
  icon: 'radio' | 'loom' | 'record' | 'cube';
};

export const products: Product[] = [
  {
    name: 'DeskRadio',
    chinese: '工位电台',
    tag: '单机弹幕软件',
    status: '可用',
    description:
      '把直播间收进桌面小窗：弹幕、直播音频、实时字幕与视频播放，全部留在本地。',
    href: 'deskradio/',
    icon: 'radio',
  },
  {
    name: 'LiveLoom Web',
    chinese: '织幕',
    tag: '网页平台',
    status: '建设中',
    description:
      '云端录制、多账号调度、场次检索与多模态分析。前后端正在重建。',
    href: 'web/',
    icon: 'loom',
  },
  {
    name: 'LiveLoom Recorder',
    chinese: '织幕录制器',
    tag: '录制节点',
    status: '规划中',
    description:
      '跨平台常驻录制节点：全量采集弹幕与礼物，可选本地转写，自动上传云端。',
    href: 'recorder/',
    icon: 'record',
  },
  {
    name: 'DanmakuKit',
    chinese: '共享内核',
    tag: '公共仓库',
    status: '可用',
    description:
      '协议解析、事件模型、React 弹幕组件与共享契约，四个项目共用一份实现。',
    href: 'danmaku-kit/',
    icon: 'cube',
  },
];
