import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  deskradio: [
    'index',
    {
      type: 'category',
      label: '快速开始',
      items: [
        'guide/quick-start',
        'guide/start',
        'guide/install',
        'guide/features',
      ],
    },
    {
      type: 'category',
      label: '核心功能',
      items: [
        'guide/account',
        'guide/room',
        'guide/danmaku',
        'guide/auto',
        'guide/live',
        'guide/listen',
        'guide/stt',
        'guide/ai',
        'guide/window',
        'guide/template',
        'guide/proxy',
      ],
    },
    'faq',
    {
      type: 'category',
      label: '技术架构',
      items: [
        'architecture/overview',
        'architecture/structure',
        'architecture/dataflow',
        'architecture/frontend',
        'architecture/backend',
      ],
    },
    {
      type: 'category',
      label: 'API 参考',
      items: ['api/bili', 'api/ipc', 'api/events', 'api/mcp'],
    },
    {
      type: 'category',
      label: '研究笔记',
      items: ['research/notes'],
    },
  ],
};

export default sidebars;
