import ClientApp from '../ClientApp';
import PairedBeforeAfterSlider from '../components/PairedBeforeAfterSlider';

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
      <h2>Remove green screen in the homepage tool</h2>
      <p>Use the <a href="#upload">green screen remover on this page</a> to upload an MP4, MOV, or WebM clip and start to green screen remove with chroma key controls. Standard preview processing runs in your browser.</p>
    </section>
    <section className="content-section">
      <h2>Choose a sample and refine the edges</h2>
      <p>For the dedicated tool and its workflow, visit the <a href="/remove-green-screen">RemoveGreen green-screen remover</a>. For CapCut-specific steps, read the <a href="/blog/how-to-remove-green-screen-in-capcut">CapCut green-screen guide</a>.</p>
      <p>Use Auto Detect or click a green patch in the preview to sample its color. Adjust Strength to key more or less of that color, Edge to soften or tighten the outline, and Spill Removal to reduce a green tint. Check hair and moving edges as you make small changes.</p>
    </section>
    <section className="content-section">
      <h2>Check before and after on the same clip</h2>
      <p>Switch between Original, Removed, and Compare in the tool to inspect the same footage before exporting. Move through several frames and check the subject outline as well as the background; uneven lighting, shadows, and motion blur can change the result from frame to frame.</p>
    </section>
    <section className="content-section">
      <h2>Export transparent WebM or replace the background</h2>
      <p>Choose transparent WebM when you need an alpha channel for compositing; the checkerboard is only a preview and is not included in the file. Alternatively, choose a solid color, image, or video background and export a composited MP4. Check transparent output in an alpha-compatible editor or player.</p>
    </section>
    <section className="content-section" id="homepage-green-screen-faq">
      <h2>Frequently asked questions</h2>
      <div className="faq-list">
        <details><summary>How do I remove a green screen from video?</summary><p>Upload a supported clip in the <a href="#upload">homepage tool</a>, sample or automatically detect the green, refine the key, and inspect the preview before export.</p></details>
        <details><summary>Can I keep the background transparent?</summary><p>Yes. Export transparent WebM for an alpha channel, then verify it in a player or editor that supports transparency.</p></details>
        <details><summary>Can I replace the green background instead?</summary><p>Yes. Select a solid color, image, or video background in the tool and export the composite as MP4.</p></details>
        <details><summary>Why might the edges look uneven?</summary><p>Uneven screen lighting, shadows, motion blur, or green spill can make keying harder. Adjust the controls gradually and inspect several frames.</p></details>
      </div>
    </section>
    <section className="content-section">
      <h2>Green screen remover: a direct answer</h2>
      <p>A green screen remover uses chroma keying to make a selected green color transparent in footage that contains a green screen. Remove Green lets you upload a supported MP4, MOV, or WebM clip, detect or sample the green, preview the result, and refine Strength, Edge, and Spill Removal. <a href="#upload">Open the green screen remover above</a> to work on a clip on this page.</p>
    </section>
    <section className="content-section">
      <h2>Example: process a green-screen clip step by step</h2>
      <p>For a repeatable test, use an MP4, MOV, or WebM clip with a visible green background. Upload it in the <a href="#upload">homepage tool</a>, choose Auto Detect or sample a green patch, and preview the keyed result. Compare Original and Removed views, then adjust Strength and Edge while checking the subject, hair, and moving outlines. Results depend on the footage, so inspect the preview rather than assuming one setting fits every clip.</p>
      <p>This comparison uses the repository's paired presenter footage: the original green-screen frame and its corresponding precomposed result. Drag the comparison control to inspect both sides; the supplied result is an example, not a guarantee for every upload.</p>
      <PairedBeforeAfterSlider
        scene="Presenter footage"
        title="Presenter before and after"
        text="A real paired example from the site's use-case footage. The After side is the supplied precomposed result, not a promise that every upload will look identical."
        paired="/use-cases-v2/scene01/scene01-before-after-paired.mp4"
        beforeAlt="Original presenter footage with a green screen"
        afterAlt="Supplied precomposed presenter result"
      />
    </section>
    <section className="content-section">
      <h2>Check edges and green spill</h2>
      <p>Use an evenly lit green background with clear separation from the subject as a starting point. Inspect hair, fine detail, and moving outlines for missing or ragged edges; adjust Edge and Strength in small steps. If a green tint remains around the subject, adjust Spill Removal. Shadows, uneven screen color, and motion blur can make a key harder to refine, so check several frames before exporting.</p>
    </section>
    <section className="content-section">
      <h2>Choose transparent output or a replacement background</h2>
      <p>Choose transparent WebM when you want an alpha channel for compositing; the checkerboard is only a preview indicator and is not part of the exported file. Check the downloaded result in an alpha-compatible editor or player and over light and dark backgrounds. Alternatively, composite the keyed subject over a solid color, image, or video background and export an MP4. Standard preview processing runs locally in your browser; transparent WebM export uses the cloud export workflow.</p>
    </section>
    <section className="content-section">
      <h2>Green screen chroma key vs. AI background removal</h2>
      <p>Chroma key depends on green-screen footage: it removes pixels matching the selected green color, with controls for strength, edges, and spill. AI background removal is a different processing approach and does not require a green screen. It may be used for footage without one, but it is not the same as the homepage green-screen color key. For green-screen footage, <a href="#upload">use the homepage chroma-key tool</a> to remove green, then export a transparent video or replace the background.</p>
    </section>
    <section className="content-section" id="green-screen-removal-faq">
      <h2>Green screen remover FAQ</h2>
      <div className="faq-list">
        <details><summary>How does green screen remove work?</summary><p>Chroma keying makes pixels matching a selected green color transparent. Use the homepage tool's preview and controls to refine the key and check edges.</p></details>
        <details><summary>Can I remove a green screen in my browser?</summary><p>Yes. Upload a supported video, sample or detect the green, and preview adjustments in the browser. Standard preview processing runs locally; transparent WebM export uses the cloud export workflow.</p></details>
        <details><summary>Which footage is a good starting point?</summary><p>Evenly lit green footage with a clearly separated subject and limited motion blur is easier to inspect and refine. Hair and moving edges may still need adjustments.</p></details>
        <details><summary>Which export keeps transparency?</summary><p>Choose transparent WebM, which carries a VP9 alpha channel. The editor or player where you open it must support alpha; the preview checkerboard is not part of the export.</p></details>
        <details><summary>Does the preview checkerboard appear in my video?</summary><p>No. It marks transparent areas in the preview. Verify the downloaded file in an alpha-supporting editor or player.</p></details>
      </div>
    </section>
    <section className="content-section">
      <h2>Try Remove Green on this page</h2>
      <p><a href="#upload">Return to the homepage Remove Green tool</a> to upload footage, preview the key, adjust its edges, and choose an export.</p>
    </section>
  </>;
}
