import { BlogArticle } from '../../../blog/BlogComponents';
import { BLOG_POSTS, getPost, isPublishedPost } from '../../../blogData';

export function generateStaticParams() { return BLOG_POSTS.map(({ slug }) => ({ slug })); }
export function generateMetadata({ params }) {
  const post = getPost(params.slug);
  if (!post) return { title: 'Guide Not Found | RemoveGreen', robots: { index: false, follow: false } };
  return { title: post.seoTitle ?? `${post.title} | RemoveGreen Guides`, description: post.description, robots: isPublishedPost(post) ? undefined : { index: false, follow: false }, alternates: { canonical: `https://removegreen.video/blog/${post.slug}` }, openGraph: { title: post.title, description: post.description, type: 'article', url: `https://removegreen.video/blog/${post.slug}`, publishedTime: post.publishedAt, modifiedTime: post.updatedAt, ...(post.heroImage ? { images: [{ url: `https://removegreen.video${post.heroImage.src}`, width: post.heroImage.width ?? 1672, height: post.heroImage.height ?? 941, alt: post.heroImage.alt }] } : {}) }, twitter: { card: 'summary_large_image', title: post.title, description: post.description, ...(post.heroImage ? { images: [`https://removegreen.video${post.heroImage.src}`] } : {}) } };
}
export default function Page({ params }) { return <BlogArticle slug={params.slug} />; }
