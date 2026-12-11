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
      <h2>Choose suitable green-screen footage</h2>
      <p>MP4, MOV, or WebM clips with an evenly lit green background and clear separation from the subject are a good starting point. Even lighting, limited motion blur, and fewer deep shadows make keying easier; hair and other fine details may need careful edge adjustments. Check the homepage tool’s upload control for formats supported by your browser.</p>
    </section>
    <section className="content-section">
      <h2>Upload your video and remove the green background</h2>
      <p>Start with the video upload control in the tool above. The standard chroma key preview runs in your browser, detects a starting green color, and lets you sample a color from the video or adjust the key. Matching pixels are removed as you refine the result; standard preview processing does not normally upload your video.</p>
      <p><a href="#upload">Upload a video to the homepage green screen remover</a> and begin removing its background.</p>
    </section>
    <section className="content-section">
      <h2>Refine edges and reduce green spill</h2>
      <p>Adjust Strength to control how much of the selected color is removed, Edge to soften or tighten the outline, and Spill Removal to reduce green tint on the subject. Inspect hair and moving edges as the clip plays. If part of the subject turns transparent, revisit the selected color and key settings.</p>
    </section>
    <section className="content-section">
      <h2>Preview the original and removed result</h2>
      <p>Use the editor’s Original, Removed, and Compare views to inspect the source and keyed result. The checkerboard indicates transparent areas in the preview; check the subject against available backgrounds as well, and review both fine edges and the full clip before exporting.</p>
    </section>
    <section className="content-section">
      <h2>Export a transparent video</h2>
      <p>When the preview looks right, choose transparent WebM in the homepage tool. The standard export creates a VP9 WebM with an alpha channel; the current free export supports clips up to 30 seconds at 720p, without a watermark. The checkerboard is a preview aid, not part of the exported video, and a compatible editor or player is needed to preserve and display transparency.</p>
      <p>For a finished scene instead of a reusable transparent clip, replace the background with a color, image, or video before exporting.</p>
    </section>
    <section className="content-section" id="green-screen-removal-faq">
      <h2>Green screen remover FAQ</h2>
      <div className="faq-list">
        <details><summary>What does green screen removal do?</summary><p>Chroma keying makes pixels that match a selected green color transparent. Use the homepage tool to refine the key, edges, and spill, then preview the result before export.</p></details>
        <details><summary>Can I remove a green screen in my browser?</summary><p>Yes. Upload a supported video to the homepage tool, select or adjust the green key, refine the edges and spill, and preview the result in your browser. The standard preview is browser-based; transparent WebM export uses the cloud export workflow.</p></details>
        <details><summary>What file contains the transparency?</summary><p>The transparent export is a WebM video with an alpha channel, not an MP4 with a checkerboard baked in. Whether transparency displays correctly depends on the editor or player.</p></details>
      </div>
    </section>
    <section className="content-section">
      <h2>Try the online green screen remover</h2>
      <p>Upload a clip to the <a href="#upload">homepage video tool</a> to remove its green background, fine-tune the result, and export transparent WebM or a replacement-background video.</p>
    </section>
  </>;
}
