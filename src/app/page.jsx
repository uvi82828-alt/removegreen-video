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
      <h2>Green screen remover: what the homepage tool does</h2>
      <p>Remove Green is a chroma-key video editor for footage with a green screen, not a general-purpose background remover. Upload a supported MP4, MOV, or WebM clip, detect or sample the green, inspect the preview, and adjust Strength, Edge, and Spill Removal. <a href="#upload">Use the green screen remover above</a> to work on your clip directly on this page.</p>
    </section>
    <section className="content-section">
      <h2>Check your footage before you remove green</h2>
      <p>Choose footage with an evenly lit green background and clear separation from the subject. Watch for shadows or uneven color, motion blur, and green spill near hair and moving edges; these can make the key harder to refine. Softer, consistent lighting and a clearly separated subject are a helpful starting point, not a guarantee of a perfect result.</p>
    </section>
    <section className="content-section">
      <h2>Green screen remove: steps and settings</h2>
      <ol>
        <li>Upload an MP4, MOV, or WebM clip in the <a href="#upload">homepage tool</a> and preview it.</li>
        <li>Use Auto Detect or sample a green area in the preview to select the color to key.</li>
        <li>Adjust Strength and Edge while checking the subject, hair, and moving outlines. Adjust Spill Removal if green tint remains; if the subject becomes transparent, revisit the sampled color and settings.</li>
        <li>Compare Original and Removed views, then choose an export format that suits the result you need.</li>
      </ol>
      <p>Results vary with lighting, motion, and subject separation. Check the preview before exporting rather than assuming one setting works for every clip.</p>
    </section>
    <section className="content-section">
      <h2>Real green screen before-and-after example</h2>
      <p>This comparison uses the repository's paired presenter footage: the original green-screen frame and its corresponding precomposed result. Drag the comparison control to inspect both sides.</p>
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
      <h2>Free green screen removal, local preview, and export</h2>
      <p>You can use the homepage tool to upload and preview a clip without paying to access this guide. Standard preview processing runs locally in your browser and does not normally upload your video. Transparent WebM export uses the cloud export workflow, so do not treat export as local-only processing.</p>
      <p>The transparent option exports WebM with a VP9 alpha channel; support for alpha depends on the editor or player you use. The preview checkerboard only indicates transparency and is not baked into the file. Inspect the downloaded result over light and dark backgrounds. A solid color, image, or video background can instead be composited and exported as MP4. Check the export output for any watermark rather than assuming one from the preview.</p>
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
