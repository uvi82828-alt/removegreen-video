import ClientApp from '../ClientApp';

export const metadata = {
  title: 'Green Screen Remover Online — Remove Green Backgrounds',
  description: 'Remove green backgrounds from videos with browser-first chroma key controls. Export transparent WebM or replace backgrounds with colors, images, or video.',
  keywords: 'green screen remover, chroma key video, transparent WebM, background replacement, online video tool',
  alternates: { canonical: '/' },
};

export default function Page() { return <><ClientApp initialPath="/" /><section className="content-section"><h2>Remove a green screen from your video</h2><p>Use RemoveGreen as an online green screen remover: upload a clip, adjust the chroma key controls, then export a transparent WebM or replace the background with a color, image, or video. You can remove a green screen right in your browser and fine-tune the result before exporting.</p></section><nav aria-label="Green-screen guides"><h2>Green-screen guides</h2><ul><li><a href="/green-screen-remover-transparent">Remove green screen for a transparent background</a></li><li><a href="/remove-green-screen-davinci-resolve-20">Remove green screen in DaVinci Resolve 20</a></li><li><a href="/remove-green-screen-capcut">Remove green screen in CapCut</a></li><li><a href="/remove-green-screen-premiere">Remove green screen in Premiere Pro</a></li><li><a href="/tools/video-background-changer">Change a video background</a></li></ul></nav></>; }
