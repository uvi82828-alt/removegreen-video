import ClientApp from '../ClientApp';

export const metadata = {
  title: 'Green Screen Remover Online — Remove Green Backgrounds',
  description: 'Remove green backgrounds from videos with browser-first chroma key controls. Export transparent WebM or replace backgrounds with colors, images, or video.',
  keywords: 'green screen remover, chroma key video, transparent WebM, background replacement, online video tool',
  alternates: { canonical: '/' },
};

export default function Page() {
  return <>
    <ClientApp initialPath="/" />
    <section className="content-section">
      <h2>Remove a green screen from your video</h2>
      <p>Use RemoveGreen as an online green screen remover: upload a clip, adjust the chroma key controls, then export a transparent WebM or replace the background with a color, image, or video. You can remove a green screen right in your browser and fine-tune the result before exporting.</p>
    </section>
    <section className="content-section">
      <h2>Choose suitable footage and a video format</h2>
      <p>Use a clip with a clearly lit green background, even lighting, and visible separation between the subject and the screen. Avoid motion blur and heavy shadows where possible; fine details such as hair and transparent objects may need extra edge adjustments. Upload a supported video file such as MP4, MOV, or WebM, and check the upload control for the formats available in your browser.</p>
    </section>
    <section className="content-section">
      <h2>How to remove a green screen</h2>
      <ol>
        <li>Upload your green-screen video using the tool above.</li>
        <li>Choose the green screen color with the chroma key controls, or use the available automatic selection.</li>
        <li>Adjust the key until the background is removed while the subject remains visible.</li>
        <li>Preview the result, choose transparent WebM or a replacement background, then export.</li>
      </ol>
    </section>
    <section className="content-section">
      <h2>Refine edges and preview the result</h2>
      <p>Fine-tune the key and edge controls to reduce green spill and keep fine details such as hair. Check the subject against the checkerboard transparency preview and other available preview backgrounds; inspect both the outline and the full clip before exporting. If an edge looks uneven, revisit the key and edge settings rather than judging it only against the original green screen.</p>
    </section>
    <section className="content-section">
      <h2>Choose transparent WebM or replace the background</h2>
      <p>Choose transparent WebM when you want to place the keyed subject over another scene in a compatible editor or player. If you want a finished scene instead, replace the background with a color, image, or video and preview the composite before export. <a href="/tools/video-background-changer">Explore the video background changer</a> for more background options.</p>
    </section>
    <section className="content-section">
      <h2>Export limits and what to do next</h2>
      <p>Export limits depend on format and resolution: 720p exports are limited to 30 seconds, 1080p WebM to 60 seconds, and 1080p MP4 to 30 seconds. Under the current plan contract, 720p MP4 and transparent WebM exports use no credits; 1080p MP4 and transparent WebM use 2 credits per 5 seconds. Express WebM uses 5 credits per 5 seconds. Review the <a href="/pricing">plans and export details</a> before choosing an option; no separate price is implied here.</p>
      <p>When the preview looks right, select an export that fits your clip and intended workflow. For editor-specific steps, continue with one of the guides below.</p>
    </section>
    <nav aria-label="Green-screen guides">
      <h2>Green-screen guides</h2>
      <ul>
        <li><a href="/green-screen-remover-transparent">Remove green screen for a transparent background</a></li>
        <li><a href="/remove-green-screen-davinci-resolve-20">Remove green screen in DaVinci Resolve 20</a></li>
        <li><a href="/remove-green-screen-capcut">Remove green screen in CapCut</a></li>
        <li><a href="/remove-green-screen-premiere">Remove green screen in Premiere Pro</a></li>
        <li><a href="/tools/video-background-changer">Change a video background</a></li>
      </ul>
    </nav>
  </>;
}
