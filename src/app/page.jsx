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
      <h2>Videos and green-screen footage that work well</h2>
      <p>Use an MP4, MOV, or WebM video with a clearly lit, evenly colored green screen and good separation between the subject and background. Even lighting, limited motion blur, and fewer deep shadows make green screen removal easier; hair and other fine edges may need additional adjustment.</p>
    </section>
    <section className="content-section">
      <h2>Upload a video and remove the green screen</h2>
      <p>Use the video upload control in the homepage tool above to start. The standard green screen remover runs its chroma key preview in your browser: it detects a starting green color, lets you pick a color from the video, and removes matching pixels as you adjust the key. Standard preview processing does not normally upload your video.</p>
      <p><a href="#upload">Upload a video to the homepage tool</a> and begin removing its background with the browser-based color key.</p>
    </section>
    <section className="content-section">
      <h2>Adjust edges and reduce green spill</h2>
      <p>Fine-tune Strength to control how much of the selected color is removed, Edge to soften or tighten the outline, and Spill Removal to reduce green tint on the subject. Inspect hair and moving edges while the clip plays, and adjust the key if parts of the subject become transparent.</p>
    </section>
    <section className="content-section">
      <h2>Preview the original and the removed result</h2>
      <p>Use the homepage editor’s Original, Removed, and Compare views to check the source against the keyed result. The transparent preview uses a checkerboard to show areas with alpha; preview against available backgrounds too, so you can spot edge artifacts before exporting.</p>
    </section>
    <section className="content-section">
      <h2>Export a video with transparency</h2>
      <p>When the result looks right, choose the transparent WebM export in the homepage tool. The standard export produces a VP9 WebM with an alpha channel; the current free export supports clips up to 30 seconds at 720p, without a watermark. A checkerboard is only a preview aid, not part of the exported video. Compatible editors and players are needed to preserve and display transparency.</p>
      <p>If you prefer a finished scene rather than a transparent clip, the tool also supports replacing the background with a color, image, or video before exporting.</p>
    </section>
    <section className="content-section" id="green-screen-removal-faq">
      <h2>Green screen remover FAQ</h2>
      <div className="faq-list">
        <details><summary>What does green screen removal do?</summary><p>Green screen removal uses chroma keying to make pixels matching a selected green color transparent. The homepage tool previews this browser-based process and lets you refine the key, edges, and spill before export.</p></details>
        <details><summary>Can I remove a green screen in my browser?</summary><p>Yes. Upload a supported video to the homepage tool, select or adjust the green key, refine the edges and spill, and preview the result in your browser. The standard preview processing is browser-based; exporting a transparent WebM uses the cloud export workflow.</p></details>
        <details><summary>What file do I get when I export transparency?</summary><p>The transparent export is a WebM video with an alpha channel, not an MP4 with a checkerboard baked in. Playback of transparency depends on the editor or player you use.</p></details>
      </div>
    </section>
    <section className="content-section">
      <h2>Remove a green screen from your video</h2>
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
      <p>The free transparent WebM export supports clips up to 30 seconds at 720p. Other format, resolution, and duration options depend on current plan availability and export limits; review the <a href="/pricing">plans and export details</a> for paid options. The tool shows applicable Credits before a paid export starts, so check the current details rather than relying on an unverified price or limit.</p>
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
