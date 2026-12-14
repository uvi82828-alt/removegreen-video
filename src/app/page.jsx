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
      <h2>Green screen footage that keys well</h2>
      <p>Start with an MP4, MOV, or WebM clip where the green background is evenly lit and clearly separated from the subject. Soft, consistent lighting helps avoid shadows and color variation that are harder to key; limiting motion blur also helps preserve detail around hair and moving edges.</p>
    </section>
    <section className="content-section">
      <h2>Green screen remove: use the browser editor</h2>
      <p>Use the green screen remover above with an MP4, MOV, or WebM clip. Upload your footage, let the editor detect green or click a green area in the preview to sample its color, then adjust Strength, Edge, and Spill Removal while the clip plays. Compare the original and removed views and check hair and moving edges before exporting. Standard preview processing runs in your browser and does not normally upload your video.</p>
      <p>This workflow is suited to evenly lit green-screen footage with clear separation between the subject and background—for example, a presenter, tutorial, or product clip. It keys a selected color, so it is not a general-purpose remover for footage without a green screen. <a href="#upload">Upload a video to remove its green screen</a> and refine the result in the editor.</p>
    </section>
    <section className="content-section">
      <h2>Remove a green screen in the browser</h2>
      <p>The homepage tool removes a selected green-screen color from supported video; it is designed for footage with a green background, not as a general-purpose background remover. Results depend on lighting, motion, and how clearly the subject separates from the screen.</p>
      <h3>Upload and preview your footage</h3>
      <p>Use the <a href="#upload">video tool above</a> to upload an MP4, MOV, or WebM clip. Preview the footage, then use Auto Detect or sample a green area so you can inspect the keyed result before export.</p>
      <h3>Adjust the key and inspect edges</h3>
      <p>Refine Strength and Edge while checking hair and moving outlines in the preview. Adjust Spill Removal if the subject has a green tint, and revisit the sampled color if parts of the subject become transparent.</p>
      <h3>Check transparent export</h3>
      <p>When you need transparency, choose transparent WebM and verify the downloaded file in an editor or player that supports alpha, over both light and dark backgrounds. The preview checkerboard indicates transparency; it is not part of the exported video.</p>
      <p><a href="#upload">Open the homepage green screen tool</a> to upload a clip, preview the key, and refine the result.</p>
    </section>
    <section className="content-section">
      <h2>Refine edges and reduce green spill</h2>
      <p>Adjust Strength to control how much of the selected color is removed, Edge to soften or tighten the outline, and Spill Removal to reduce green tint on the subject. Check hair and moving edges as the clip plays; if part of the subject turns transparent, revisit the sampled color and key settings.</p>
    </section>
    <section className="content-section">
      <h2>Preview and export the keyed video</h2>
      <p>Compare the Original, Removed, and Compare views to inspect the source and keyed result. The checkerboard marks transparent areas in the preview, but is not part of the export. Check the subject against available backgrounds to spot edge artifacts before exporting.</p>
      <p>Choose transparent WebM for a VP9 video with an alpha channel; transparency must be supported by the editor or player where you use it. After downloading, open the file in its intended editor or a player that supports alpha and test it over both light and dark backgrounds. The checkerboard in the preview is only a transparency indicator, not part of the exported video. If you choose a solid color, image, or video background instead, export the composited scene as MP4.</p>
      <p>For a focused green screen remove workflow, open the <a href="/chroma-key-online">online chroma key tool</a> to upload a clip, preview the key, and refine its edges before export.</p>
    </section>
    <section className="content-section" id="green-screen-removal-faq">
      <h2>Green screen remover FAQ</h2>
      <div className="faq-list">
        <details><summary>How does a green screen remover work?</summary><p>It uses chroma keying to make pixels matching a selected green color transparent. In the homepage tool, preview the key and adjust its strength, edges, and spill before exporting.</p></details>
        <details><summary>Can I remove a green screen in my browser?</summary><p>Yes. Upload a supported video, sample or adjust the green key, then refine and preview the result in the browser. Standard preview processing runs locally in your browser; transparent WebM export uses the cloud export workflow.</p></details>
        <details><summary>What file keeps the background transparent?</summary><p>The transparent export is a WebM video with an alpha channel, not an MP4 with a checkerboard baked in. Transparency display depends on the editor or player.</p></details>
        <details><summary>What footage is easiest to remove a green screen from?</summary><p>Evenly lit green footage with clear subject separation and limited motion blur is a good starting point. Fine details such as hair may still need edge adjustments.</p></details>
      </div>
    </section>
    <section className="content-section">
      <h2>Try the online green screen remover</h2>
      <p>Upload a clip to the <a href="#upload">homepage video tool</a> to remove its green background, fine-tune the result, and export transparent WebM or a replacement-background video.</p>
    </section>
  </>;
}
