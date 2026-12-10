import '../styles.css';
import '../seo-pages.css';
import AnalyticsTags from '../components/AnalyticsTags';

export const metadata = {
  metadataBase: new URL('https://removegreen.video'),
  title: {
    default: 'Green Screen Remover Online — Remove Green Backgrounds',
    template: '%s',
  },
  description: 'Remove green backgrounds online with browser-first chroma key tools. Export transparent WebM or replace video backgrounds with solid colors, images, or video.',
  keywords: 'green screen remover, chroma key video, transparent WebM, background replacement, online video tool',
  openGraph: {
    type: 'website',
    siteName: 'RemoveGreen',
    title: 'Green Screen Remover Online — Remove Green Backgrounds',
    description: 'Remove green backgrounds online with browser-first chroma key tools. Export transparent WebM or replace video backgrounds with solid colors, images, or video.',
    url: 'https://removegreen.video/',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'RemoveGreen green screen video removal tool' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Green Screen Remover Online — Remove Green Backgrounds',
    description: 'Remove green backgrounds online with browser-first chroma key tools.',
    images: ['/og-image.png'],
  },
  icons: {
    icon: [{ url: '/favicon-v4.png', type: 'image/png', sizes: '512x512' }],
    shortcut: [{ url: '/favicon-v4.png', type: 'image/png', sizes: '512x512' }],
    apple: [{ url: '/apple-touch-icon-v4.png', sizes: '512x512', type: 'image/png' }],
    other: [{ rel: 'icon', url: '/favicon.ico', type: 'image/x-icon' }],
  },
};

export default function RootLayout({ children }) {
  return <html lang="en"><body><AnalyticsTags />{children}</body></html>;
}
