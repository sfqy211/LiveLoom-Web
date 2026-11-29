import React from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import styles from './index.module.css';

const collections = [
  {
    name: 'LiveLoom Web',
    tag: '主产品 · 网页平台',
    path: 'liveloom/',
    description:
      '当前 Vue 3 + .NET 10 实现的录制链路、数据存储、API、部署与重构记录，以及 React + Rust 新版本的规划。',
    action: '查看 LiveLoom Web 文档',
  },
  {
    name: 'DeskRadio',
    tag: '客户端产品',
    path: 'deskradio/',
    description:
      '单机弹幕软件的安装、窗口、弹幕收发、听视频、语音转字幕、AI 接入，以及架构与 IPC/MCP 参考。',
    action: '查看 DeskRadio 文档',
  },
  {
    name: 'DanmakuKit',
    tag: '共享内核',
    path: 'danmaku-kit/',
    description:
      'Bilibili 协议、事件模型、Rust API、React 弹幕组件与共享契约，三个项目共用一份实现。',
    action: '查看 DanmakuKit API',
  },
];

export default function Home() {
  const baseUrl = useBaseUrl('/');

  return (
    <Layout
      title="LiveLoom 文档"
      description="LiveLoom 品牌下 LiveLoom Web、DeskRadio 与 DanmakuKit 的统一文档。"
    >
      <header className={styles.hero}>
        <div className={styles.heroInner}>
          <p className={styles.kicker}>LIVELOOM DOCS</p>
          <h1 className={styles.title}>
            三个项目，
            <br />
            一份文档。
          </h1>
          <p className={styles.subtitle}>
            LiveLoom 是一个品牌：LiveLoom Web 是主产品，DeskRadio 是客户端产品，
            DanmakuKit 是两者共用的内核。这里集中维护三者的安装、使用与开发文档。
          </p>
          <div className={styles.actions}>
            <Link className={styles.primaryAction} to={`${baseUrl}liveloom/`}>
              从 LiveLoom Web 开始
            </Link>
            <a className={styles.secondaryAction} href="https://sfqy211.github.io/LiveLoom/">
              返回生态首页
            </a>
          </div>
        </div>
        <div className={styles.loom} aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.grid}>
          {collections.map((collection) => (
            <Link
              key={collection.name}
              className={styles.card}
              to={`${baseUrl}${collection.path}`}
            >
              <div className={styles.cardTop}>
                <span className={styles.tag}>{collection.tag}</span>
                <span className={styles.arrow}>→</span>
              </div>
              <h2 className={styles.cardTitle}>{collection.name}</h2>
              <p className={styles.cardDescription}>{collection.description}</p>
              <span className={styles.cardAction}>{collection.action}</span>
            </Link>
          ))}
        </section>

        <section className={styles.note}>
          <p>
            文档站与官网同域：官网在 <code>/LiveLoom/</code>，文档在{' '}
            <code>/LiveLoom/docs/</code>。搜索会覆盖三个项目的全部页面。
          </p>
        </section>
      </main>
    </Layout>
  );
}
