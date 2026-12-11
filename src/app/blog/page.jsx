import { BLOG_POSTS, isPublishedPost } from '../../blogData';

export const metadata = { title: 'Green Screen Video Guides & Chroma Key Tips | RemoveGreen', description: 'Browse practical guides to green-screen workflows, chroma key, screen color choices, transparent video, and editing software.', keywords: 'green screen guide, chroma key tips, green spill removal, transparent video, video editing tutorials', alternates: { canonical: '/blog' } };

const groups = [
  { title: 'Green screen operations', description: 'Practical removal, preview, and troubleshooting guides.', slugs: ['how-to-remove-green-screen-from-video', 'how-to-remove-green-screen-without-installing-software', 'how-to-remove-a-green-screen-from-short-videos', 'how-to-preview-a-green-screen-cutout-before-exporting', 'how-to-remove-green-spill', 'understanding-green-screen-removal-settings', 'remove-green-screen-around-hair', 'fix-jagged-green-screen-edges', 'how-to-fix-green-screen-shadows', 'how-to-remove-green-screen-reflections', 'why-does-my-subject-look-transparent-after-chroma-key', 'how-to-fix-dark-faces-after-green-screen-removal', 'how-to-remove-green-halos-around-a-subject', 'how-to-fix-missing-body-parts-after-chroma-key', 'why-does-my-green-screen-look-noisy-or-grainy', 'when-should-you-use-green-screen-removal'] },
  { title: 'Chroma key principles', description: 'Understand color-based keying and how it separates a subject.', slugs: ['what-is-chroma-key-and-how-does-it-work', 'how-do-green-screens-work', 'chroma-key-vs-ai-background-removal-whats-different', 'how-to-choose-the-right-chroma-key-color'] },
  { title: 'Green screen vs. blue screen', description: 'Compare screen colors and choose what fits the shot.', slugs: ['green-screen-vs-blue-screen-whats-the-difference', 'why-are-green-screens-used-in-video-production'] },
  { title: 'Transparent video formats', description: 'Choose an output and verify transparency in its destination.', slugs: ['how-to-export-transparent-video', 'webm-vs-mp4-transparency', 'transparent-webm-black-background', 'what-is-an-alpha-channel-in-video', 'how-to-check-if-a-video-has-transparency', 'how-to-play-transparent-webm-videos', 'how-to-create-a-transparent-video-overlay'] },
  { title: 'Software workflows', description: 'Explore browser-based and editor-specific ways to work with footage.', slugs: ['how-to-remove-green-screen-without-installing-software'] },
];

function GuideList({ slugs }) {
  const posts = slugs.map((slug) => BLOG_POSTS.find((post) => post.slug === slug)).filter(isPublishedPost);
  if (!posts.length) return null;
  return <ul className="blog-related-list">{posts.map((post) => <li key={post.slug}><a className="blog-related-link" href={`/blog/${post.slug}`}><span><strong>{post.title}</strong><br /><span>{post.description}</span></span><span className="blog-related-arrow" aria-hidden="true">↗</span></a></li>)}</ul>;
}

export default function Page() {
  return <div className="blog-page"><header><a className="brand" href="/" aria-label="RemoveGreen home">RemoveGreen</a><nav className="desktop-nav"><a href="/remove-green-screen-from-video">Tools</a><a href="/pricing">Pricing</a><a href="/blog">Blog</a></nav><div className="header-actions"><a className="header-upload" href="/remove-green-screen-from-video">Upload Video</a></div></header><main>
    <section className="blog-hero"><div><span className="eyebrow">REMOVEGREEN GUIDES</span><h1>Green Screen Guides</h1><p>Browse focused advice on keying, transparent video, and practical editing workflows.</p></div><a className="primary-button" href="/remove-green-screen-from-video">Try the green screen tool <span aria-hidden="true">→</span></a></section>
    {groups.map((group, index) => <section className="blog-section" key={group.title} aria-labelledby={`guide-group-${index}`}><div className="blog-section-heading"><span className="eyebrow">GUIDE COLLECTION</span><h2 id={`guide-group-${index}`}>{group.title}</h2><p>{group.description}</p></div><GuideList slugs={group.slugs} /></section>)}
    <section className="blog-final-cta"><div><span className="eyebrow">READY TO CREATE?</span><h2>Try your footage in the tool.</h2><p>Upload a green-screen clip, preview the cutout, and choose an output.</p></div><a className="primary-button" href="/remove-green-screen-from-video">Open the green screen tool <span aria-hidden="true">→</span></a></section>
  </main><footer><div><a className="brand" href="/">RemoveGreen</a><p>Browser-first green screen removal for video creators.</p></div><div className="footer-links"><a href="/pricing">Pricing</a><a href="/blog">Blog</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div></footer></div>;
}
