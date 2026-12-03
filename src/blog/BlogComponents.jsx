"use client";

import { useMemo, useState } from 'react';
import { BLOG_CATEGORIES, BLOG_POSTS, getPost } from '../blogData';
function SiteHeader() { return <header><a className="brand" href="/" aria-label="RemoveGreen home"><img className="brand-mark" src="/favicon-v4.png" alt="" aria-hidden="true" /> RemoveGreen</a><nav className="desktop-nav"><a href="/remove-green-screen-from-video">Tools</a><a href="/pricing">Pricing</a><a href="/blog">Blog</a></nav><div className="header-actions"><a className="header-upload" href="/remove-green-screen-from-video">Upload Video</a></div></header>; }
function SiteFooter() { return <footer><div><a className="brand" href="/">RemoveGreen</a><p>Browser-first green screen removal for video creators.</p></div><div className="footer-links"><a href="/pricing">Pricing</a><a href="/blog">Blog</a><a href="/feedback">Feedback</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/refund">Refund</a></div></footer>; }

function ArticleSchema({ post }) {
  const schema = {
    '@context': 'https://schema.org', '@type': 'Article', headline: post.title,
    description: post.description,
    ...(post.publishedAt ? { datePublished: post.publishedAt } : {}),
    ...(post.updatedAt ? { dateModified: post.updatedAt } : {}),
    mainEntityOfPage: { '@type': 'WebPage', '@id': `https://removegreen.video/blog/${post.slug}` },
    ...(post.heroImage ? { image: [`https://removegreen.video${post.heroImage.src}`, ...(post.bodyImage ? [`https://removegreen.video${post.bodyImage.src}`] : [])] } : {}),
    author: { '@type': 'Organization', name: 'RemoveGreen Editorial Team', url: 'https://removegreen.video/' },
    publisher: { '@type': 'Organization', name: 'RemoveGreen', url: 'https://removegreen.video/' },
  };
  const breadcrumb = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Blog', item: 'https://removegreen.video/blog' },
    { '@type': 'ListItem', position: 2, name: post.categoryLabel, item: 'https://removegreen.video/blog' },
    { '@type': 'ListItem', position: 3, name: post.title, item: `https://removegreen.video/blog/${post.slug}` },
  ] };
  const faq = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: post.faq.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })) };
  return <><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} /><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }} /><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} /></>;
}

function PostCard({ post, featured = false }) {
  return <article className={`blog-card ${featured ? 'blog-card-featured' : ''}`}><div className="blog-card-meta"><span>{post.categoryLabel}</span><span>{post.readingTime}</span></div><h3><a href={`/blog/${post.slug}`}>{post.title}</a></h3><p>{post.description}</p><a className="blog-read-link" href={`/blog/${post.slug}`}>Read Guide <span aria-hidden="true">→</span></a></article>;
}

const isPublishedPost = (post) => post.status === 'published' || post.status == null;

export function BlogHome() {
  const [category, setCategory] = useState('all');
  const publishedPosts = BLOG_POSTS.filter(isPublishedPost);
  const filtered = useMemo(() => category === 'all' ? publishedPosts : publishedPosts.filter((post) => post.category === category), [category, publishedPosts]);
  const featured = publishedPosts.filter((post) => post.featured).slice(0, 3);
  return <div className="blog-page"><SiteHeader /><main>
    <section className="blog-hero"><div><span className="eyebrow">REMOVEGREEN GUIDES</span><h1>Master Green Screen Video Editing.</h1><p>Practical tutorials, troubleshooting tips, and guides to transparent video and background replacement.</p></div><a className="primary-button" href="/remove-green-screen-from-video">Try RemoveGreen Free <span aria-hidden="true">→</span></a></section>
    <section className="blog-filter-wrap" aria-label="Filter guides"><div className="blog-filter" role="tablist">{BLOG_CATEGORIES.map((item) => <button key={item.slug} type="button" role="tab" aria-selected={category === item.slug} className={category === item.slug ? 'active' : ''} onClick={() => setCategory(item.slug)}>{item.label}</button>)}</div></section>
    <section className="blog-section" aria-labelledby="featured-title"><div className="blog-section-heading"><span className="eyebrow">FEATURED GUIDES</span><h2 id="featured-title">Start With These Guides</h2></div><div className="blog-featured-grid">{featured.map((post) => <PostCard key={post.slug} post={post} featured />)}</div></section>
    <section className="blog-section blog-topics" aria-labelledby="topics-title"><div className="blog-section-heading"><span className="eyebrow">BROWSE BY TOPIC</span><h2 id="topics-title">Explore by Topic</h2></div><div className="blog-topic-grid">{BLOG_CATEGORIES.slice(1).map((item) => <button type="button" className="blog-topic-card" key={item.slug} onClick={() => { setCategory(item.slug); document.getElementById('all-guides')?.scrollIntoView({ behavior: 'smooth' }); }}><span className="blog-topic-icon" aria-hidden="true">↗</span><strong>{item.label}</strong><span>{item.description}</span></button>)}</div></section>
    <section className="blog-section" id="all-guides" aria-labelledby="all-guides-title"><div className="blog-section-heading"><span className="eyebrow">LATEST GUIDES</span><h2 id="all-guides-title">All Guides</h2></div><div className="blog-card-grid">{filtered.map((post) => <PostCard key={post.slug} post={post} />)}</div></section>
    <section className="blog-final-cta"><div><span className="eyebrow">READY TO CREATE?</span><h2>Put What You’ve Learned Into Practice.</h2><p>Try your own green screen footage with RemoveGreen.</p></div><a className="primary-button" href="/remove-green-screen-from-video">Try RemoveGreen Free <span aria-hidden="true">→</span></a></section>
  </main><SiteFooter /></div>;
}

export function BlogArticle({ slug }) {
  const post = getPost(slug);
  if (!post || ['draft', 'review'].includes(post.status)) return <div className="blog-page"><SiteHeader /><main><section className="blog-article-empty"><h1>Guide not found</h1><p>That guide is not published.</p><a href="/blog">Back to all guides</a></section></main><SiteFooter /></div>;
  const headings = post.sections.filter((section) => section.heading).map((section) => section.heading);
  const heroFigure = post.heroImage ? <figure className="blog-hero-figure"><img src={post.heroImage.src} alt={post.heroImage.alt} width={post.heroImage.width ?? 1672} height={post.heroImage.height ?? 941} fetchPriority="high" /><figcaption>{post.heroImage.caption}</figcaption></figure> : null;
  return <div className="blog-page"><ArticleSchema post={post} /><SiteHeader /><main><article className="blog-article"><nav className="blog-breadcrumb" aria-label="Breadcrumb"><a href="/blog">Blog</a><span>/</span><span>{post.categoryLabel}</span><span>/</span><span>{post.title}</span></nav><header className="blog-article-header"><div className="blog-card-meta"><span>{post.categoryLabel}</span><span>{post.readingTime}</span></div><h1>{post.title}</h1><p className="blog-article-description">{post.description}</p><div className="blog-article-byline">RemoveGreen Editorial Team <span>·</span> Published {post.publishedAt} <span>·</span> Updated {post.updatedAt}</div>{heroFigure}</header><div className="blog-article-layout"><aside className="blog-toc"><strong>In this guide</strong><ol>{headings.map((heading) => <li key={heading}><a href={`#${heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`}>{heading}</a></li>)}</ol></aside><div className="blog-article-body"><p className="blog-lede">{post.intro}</p>{post.sections.map((section, index) => { const id = section.heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''); return <section key={section.heading} id={id}>{post.bodyImage && (post.slug === 'how-to-fix-green-screen-shadows' ? section.heading === 'Fix an existing clip in the right order' : index === 1) && <figure className="blog-inline-figure"><img src={post.bodyImage.src} alt={post.bodyImage.alt} width={post.bodyImage.width ?? 1672} height={post.bodyImage.height ?? 941} loading={['what-is-an-alpha-channel-in-video', 'how-to-check-if-a-video-has-transparency'].includes(post.slug) ? 'eager' : 'lazy'} /><figcaption>{post.bodyImage.caption}</figcaption></figure>}<h2>{section.heading}</h2>{section.paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}{section.list && <ol>{section.list.map((item) => <li key={item}>{item}</li>)}</ol>}{section.subsections?.map((subsection) => <div key={subsection.heading}><h3>{subsection.heading}</h3>{subsection.paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</div>)}</section>; })}{post.contextualLinks?.length > 0 && <p className="blog-contextual-links">For the next step, read <>{post.contextualLinks.map(([label, relatedSlug], index) => <span key={relatedSlug}>{index > 0 && (index === post.contextualLinks.length - 1 ? ', and ' : ', ')}<a href={relatedSlug.startsWith('/') ? relatedSlug : `/blog/${relatedSlug}`}>{label}</a></span>)}</>.</p>}<div className="blog-tool-cta"><strong>Ready to test your footage?</strong><span>Remove a green screen in your browser, preview the result, and choose the output your project needs.</span><a className="primary-button" href={post.primaryTool}>Try RemoveGreen Free <span aria-hidden="true">→</span></a></div><section className="blog-faq" aria-labelledby="faq-title"><h2 id="faq-title">Frequently asked questions</h2>{post.faq.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</section>{post.related?.length > 0 && <section className="blog-related" aria-labelledby="related-title"><h2 id="related-title">Related guides</h2><ul className="blog-related-list">{post.related.map((relatedSlug) => { const relatedPost = getPost(relatedSlug); if (!relatedPost || ['staged', 'draft', 'review'].includes(relatedPost.status)) return null; return <li key={relatedSlug}><a className="blog-related-link" href={`/blog/${relatedPost.slug}`}><span>{relatedPost.title}</span><span className="blog-related-arrow" aria-hidden="true">↗</span></a></li>; })}</ul></section>}</div></div></article></main><SiteFooter /></div>;
}

export { BLOG_POSTS };
