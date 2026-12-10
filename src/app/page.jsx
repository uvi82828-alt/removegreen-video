import ClientApp from '../ClientApp';

export const metadata = {
  title: 'Green Screen Remover Online — Remove Green Backgrounds',
  description: 'Remove green backgrounds from videos with browser-first chroma key controls. Export transparent WebM or replace backgrounds with colors, images, or video.',
  keywords: 'green screen remover, chroma key video, transparent WebM, background replacement, online video tool',
  alternates: { canonical: '/' },
};

export default function Page() { return <><ClientApp initialPath="/" /><nav aria-label="Green-screen guides"><h2>Green-screen guides</h2><ul><li><a href="/green-screen-remover-transparent">Remove green screen for a transparent background</a></li><li><a href="/remove-green-screen-davinci-resolve-20">Remove green screen in DaVinci Resolve 20</a></li><li><a href="/remove-green-screen-capcut">Remove green screen in CapCut</a></li><li><a href="/remove-green-screen-premiere">Remove green screen in Premiere Pro</a></li><li><a href="/tools/video-background-changer">Change a video background</a></li></ul></nav></>; }
