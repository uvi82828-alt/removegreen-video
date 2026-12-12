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
      <h2>Remove a green background in the browser</h2>
      <p>Upload a supported clip to the green screen remover above. Its standard chroma key preview starts with a detected green color; you can sample a color from the video and adjust the key so matching pixels become transparent. Standard preview processing runs in your browser and does not normally upload your video.</p>
      <p><a href="#upload">Upload a video to remove its green background</a> and refine the result in the editor.</p>
    </section>
    <section className="content-section">
      <h2>Refine edges and reduce green spill</h2>
      <p>Adjust Strength to control how much of the selected color is removed, Edge to soften or tighten the outline, and Spill Removal to reduce green tint on the subject. Check hair and moving edges as the clip plays; if part of the subject turns transparent, revisit the sampled color and key settings.</p>
    </section>
    <section className="content-section">
      <h2>Preview and export the keyed video</h2>
      <p>Compare the Original, Removed, and Compare views to inspect the source and keyed result. The checkerboard marks transparent areas in the preview, but is not part of the export. Check the subject against available backgrounds to spot edge artifacts before exporting.</p>
      <p>Choose transparent WebM for a VP9 video with an alpha channel. The current free export supports clips up to 30 seconds at 720p without a watermark; use a compatible editor or player to preserve and display transparency. You can also replace the background with a color, image, or video before exporting a finished scene.</p>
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
