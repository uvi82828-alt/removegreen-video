import ClientApp from '../../../ClientApp';

export const metadata = {
  title: 'Video Background Changer Online | RemoveGreen Tool',
  description: 'Replace green-screen video backgrounds online with solid colors, images, or video, then export clean H.264 MP4 files at 720p or 1080p resolution.',
  keywords: 'video background changer, green screen replacement, solid color background, H.264 MP4, 1080p export',
  alternates: { canonical: '/tools/video-background-changer' },
  openGraph: { title: 'Video Background Changer Online | RemoveGreen Tool', description: 'Replace green-screen video backgrounds online with solid colors, images, or video, then export clean H.264 MP4 files at 720p or 1080p resolution.', url: '/tools/video-background-changer', type: 'website', images: [{ url: '/og-image.png' }] },
};

export default function Page() {
  return <ClientApp initialPath="/tools/video-background-changer" />;
}
