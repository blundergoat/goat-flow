---
goat-flow-reference-version: "1.21.0"
---
# AI Image Creation

Use this playbook to art-direct, prompt, generate, edit, or review AI imagery. Judge creative choices against the brief and the placement where people will see the image.

## Availability Check

Choose the route from the requested deliverable. Art direction and prompt writing require no image generator.

- **Art direction only** - Return the concept, medium, and visual choices that matter for the placement. If the user wants options, explain what each would communicate.
- **Prompt only** - Return a ready-to-use prompt plus any required inputs and tool settings. Follow the new-image or edit instructions in [Art Direction and Generation](#art-direction-and-generation).
- **Review only** - Open the supplied image and use the [Visual Quality Gate](#visual-quality-gate). Return findings and suggested changes. If the asset is inaccessible, request an inspectable copy.
- **Generate or edit** - No single command proves availability. Check in this order and use the first route that supports the operation, inputs, output settings, and retrieval: an image tool or skill the harness lists, then an image integration the project documents, such as a script with a settings example. Run a documented helper as written. A guard that blocks a command naming a secret file does not make the helper unavailable: read its settings example for the supported route, and never work around the guard. If no route supports the request, return a prompt with the required inputs and settings, and name the missing capability. Otherwise follow the full workflow.

## Project Authority

The brief and project visual standards govern creative intent, identity, asset use, and delivery requirements. If no project direction covers a decision, use this playbook's defaults. Active instructions remain controlling. Project conventions and playbook defaults cannot override safety, accepted architecture, asset permissions, verified facts, evidence requirements, or verification gates.

## Intent and Boundary

Make a clear visual choice about what the image communicates and how it does so. Preserve the brief's subject, required content, and chosen aesthetic. Judge the image against its intended medium and use.

Use generation for imagery that benefits from photographic, illustrative, or other raster treatment. For an existing vector asset, edit the source when the result needs scalable geometry or controlled spacing. Build exact diagrams, charts, and labels from verified source content with the appropriate diagram, plotting, or layout tool. A generated concept can inform a production asset.

## Art Direction and Generation

1. **Read the brief.** Identify the purpose, audience, subject, desired effect, and placement. Separate requirements such as crop, aspect ratio, dimensions, copy space, exact text, transparency, or preserved features from decisions the brief leaves open. Resolve ambiguity that would materially change the subject, direction, or deliverable. Use the placement and project style for routine choices. Done when the requirements and the open decisions are listed separately.
2. **Identify the inputs.** Inspect supplied images when accessible. Name the edit target and each reference's role, such as product geometry, layout, or light. Translate an artist reference into visible traits such as brushwork or colour. Request a missing image when it is essential to making or checking the edit. For a series, list the features every image must share and those that may vary. Done when every input has a role.
3. **Confirm what you may send and depict.** Upload an image to the provider only when the project may share it there, as shown by the brief, a licence, or a note beside the file. A request to edit or use a specific project image counts as permission to send that image, unless a note marks it internal. Otherwise ask the user before uploading it. Before depicting a specific real person, a third-party character, or a third-party brand, follow the project's rule; when none exists, ask the user first. Send a permitted reference through the tool's reference control rather than describing it in words; when permission is unclear, ask rather than settle for a description. Done when every upload and every named subject has a stated basis.
4. **Choose a concept and medium.** For conceptual imagery, identify what changes, what depends on what, or where the tension lies. Choose an action, relationship, or viewpoint that makes it visible. Select the medium for this idea and the project's visual identity. For a faithful depiction, use supplied or verified details and identify an illustrative reconstruction when viewers could mistake it for documentary evidence. For a narrow edit, carry the original art direction straight into the edit prompt. When pixels outside an edit must stay exact, plan to composite the changed region over the original or edit the source file, because a generated edit can shift the whole frame. Done when the concept, medium, and edit method are stated.
5. **Set composition, colour, and light.** Frame the subject for the intended crop and place any copy where it will be readable. Use scale, contrast, edges, and detail to guide attention. For an all-over pattern or abstract field, decide how the eye should move across the frame. Name each colour and where it goes, such as ground, subject, or accent, and set the tonal range for the placement. Where physical realism matters, let shadows, reflections, and surface variation follow from the light sources and materials. Done when the crop, focal point, copy space, and named colours are fixed.
6. **Write the prompt.** For a new image, describe the subject, framing, medium, and distinguishing details. For a photograph, specify the camera position, light source, or plane of focus when it affects what the viewer sees. Use a specific exclusion when it protects a requirement or corrects an observed defect. For an edit, lead with the target, the change and its extent, and the features to preserve. Quote required lettering exactly and give its placement. If copy will be added in layout, specify the space to reserve. Use documented output controls for size, format, and transparency where supported. For OpenAI image models, open the [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting) for API parameters, reference inputs, and exact-text advice. For Gemini image models, open the [Google DeepMind image prompt guide](https://deepmind.google/models/gemini-image/prompt-guide/) for prompting, exact-text, and aspect-ratio advice. Done when every requirement from step 1 appears in the prompt or the output settings.
7. **Generate and inspect.** Honour the requested image count. When the count is open, start with one unless comparing two drafts would resolve a creative choice within the time and generation budget. Vary a meaningful decision such as viewpoint and hold shared requirements fixed across variants. Save each attempt under a new versioned name, such as `cover-v1.png` then `cover-v2.png`, so the last good version survives. Compare an edit with the original for both the requested change and the protected features. Apply the [Visual Quality Gate](#visual-quality-gate) to each candidate, and check every mandatory requirement before accepting a first draft. Done when one attempt passes the gate or the gate's revision limit is reached.
8. **Deliver.** Copy the approved file to the requested destination in the requested format; a file left only in a tool's cache folder is not delivered. Deliver a series as a complete set only after its set check passes; passing images may still go out as a named partial set. If a required check fails or is pending, mark the image provisional and name the check. Done when the destination holds the approved file, or the reply names each provisional image and its check.

## Contextual Visual Diagnostics

Flag a choice when you can state how it harms the brief, medium, or intended placement. Use the diagnosis to request a concrete change. These cues describe visual quality and cannot establish image provenance.

| Symptom | What to check and change |
|---|---|
| Background ornament or uniform micro-detail competes with the subject | Give the focal point more contrast or simplify competing edges nearby. Keep ornament when it is part of the brief. |
| Surfaces look waxy or uniformly polished | Describe material-specific texture and reflectivity. Polished metal can have tight reflections while adjacent fabric diffuses light. |
| Bloom, HDR, sharpening, or saturation flatten the hierarchy | Recover readable highlights, midtones, and shadows. Concentrate high contrast and saturation where they support attention. |
| Rim light, lens flare, particles, or shallow focus obscure the scene | Tie the effect to a source, environment, or point of view. Choose a depth of field that keeps required context readable. |
| Symmetry, neon, chrome, or gradients feel like defaults | Check whether they serve the subject or visual identity. Keep requested symmetry, chrome, or neon and judge its framing, reflections, and light spill on their own terms. |
| Stock poses, literal metaphors, or borrowed futuristic motifs make the idea interchangeable | Give the subject a purposeful action, an identifiable setting, or a specific relationship that communicates the brief. |
| Mixed techniques, uniform scratches, or decorative grain distract from the subject | Give each technique a purpose. Put wear where the object was handled, or let the chosen medium explain the marks. |
| Muted colour or empty space weakens a brief that calls for intensity or abundance | Restore the saturation or density the brief calls for. Use scale, spacing, or contrast to keep key elements readable. |

Translate vague praise such as `masterpiece` or `trending on ArtStation` into a visible choice. Terms such as `cinematic` or `hyperrealistic` can stay when you specify the intended framing, light, or material detail. If `8K` is a delivery requirement, set and verify the actual dimensions.

## Review by Medium

| Medium or use | Inspect first |
|---|---|
| Photography | A viewpoint, focus, and light suited to the subject. For people, check gesture and expression |
| Product imagery | Geometry, proportions, materials, branding, and small markings against the product brief or reference |
| Editorial illustration | A specific visual idea, a readable silhouette, and economy of marks |
| Game concept art | Distinct silhouettes, scale, and environmental storytelling. For playable spaces, check specified routes, clearances, and interaction points |
| Pixel art | Consistent pixel grid, palette discipline, clean clusters, and readability at native scale |
| Graphic design | Hierarchy, alignment, exact typography, and reproduction at the intended size |
| Painting | Marks, colour relationships, and edge transitions characteristic of the paint and support |
| Printmaking | Ink coverage, layering, registration, and paper surface suited to the named process |
| 3D rendering | Geometry, contact shadows, material response, and coherent reflections |
| Technical diagram | Fidelity to the source, legible labels, correct relationships, and readable information hierarchy |
| Logo or app icon | One simple symbol unless the brief asks for a combination, a distinct silhouette, legibility on a real downscale to the smallest display size, monochrome performance, and scalable geometry |
| Blog cover | A concept tied to the article, a recognisable thumbnail, and a crop that preserves the focal point and copy space |

## Visual Quality Gate

Open the supplied image for a review or the final export for delivery. Check it at the intended display size and crop, including any overlay or background. Inspect detail at native resolution for cutout edges, lettering, or a suspected defect. If only a preview is available, report what it shows and identify checks that require the original file.

- **Brief and concept** - Does the image communicate the intended idea to the audience? Are required subjects, copy, and brand features present and correct?
- **Composition** - Does the eye land where intended? Do the crop, subject scale, hierarchy, and negative space work in the target placement?
- **Coherence** - Do abstraction, mark making, light, materials, perspective, proportions, and object interactions hold together for the chosen medium? Check anatomy, shadows, reflections, and repeated shapes where they matter.
- **Production fit** - Compare required text, numbers, and source features with the brief or reference. Check the file's actual dimensions and format against the delivery requirements. For a cutout, verify that the intended background pixels are transparent and inspect the edges against light and dark backgrounds.
- **Series** - For a set, view the images side by side against the shared features from step 2. Hold the set when any image breaks one, even if that image passes on its own.
- **Measured checks** - Use available tools to verify that a reserved headline or logo crop is plain, compare pixels outside an edit exactly with the original, and read the actual dimensions. An FFmpeg edge filter can check the crop. Name any measurements you could not make. View a symmetric design beside its mirror image. Inspect large plain areas, such as sky, ceiling, or wall, at native resolution for smears, banding, or invented structure.

For a review, state what you inspected. For each finding, name the affected area, visible defect, effect on the brief, and smallest correction. If the image meets the brief, say which checks support that judgement. Identify your inspection of an image you generated as self-review. Before delivering an image with requirements a measurement cannot settle, such as exact text, a natural-looking edit, or a likeness, have a fresh reviewer check them where the harness allows: a sub-agent or person given only the brief and the image. When audience interpretation matters, a user pick or an authorised independent review can help. Give the reviewer the brief, the image, and any references needed to judge fidelity. Let them interpret the image before explaining the concept.

When revising, correct the most important defect and recheck protected features. The revision limit is three attempts at the same defect, then one change of prompt, input, or production method and one more attempt. If the defect remains, stop and deliver the image marked provisional, naming the failed check. Stop sooner when the required checks pass or further correction is infeasible.

## Troubleshooting

| Problem | Next action |
|---|---|
| The output is polished but could illustrate many unrelated briefs | Keep the requirements and change the central action, relationship, or viewpoint before changing rendering details. |
| The image fails at thumbnail size or the placement crops the subject | Adjust the subject scale, framing, and copy space for the actual target. Review the crop again. |
| The edit changes identity, artwork, or layout beyond the requested region | Restart from the last good input and narrow the edit. If surrounding pixels must match exactly, composite the changed region over the original, export losslessly, and compare pixels outside the edit. Some tools change colour while compositing, such as ffmpeg's overlay filter, which works in YUV unless set to RGB, so a composite is exact only once that comparison passes. |
| Exact type, a logo, or a diagram drifts | Place verified text, supplied assets, or diagram geometry in the final layout using the source tool and recheck the rendered result. |
| The generator times out, or only part of a set succeeds | Keep the images that passed the gate. Retry a failed image within the revision limit, then deliver the passing images and name each missing or failed one with its check. |

## Prompt Examples

These illustrative prompts show the expected input shape. The first pair addresses a wide article cover about untangling AI-generated software, with space on the left for a headline.

**Generic direction (an example to avoid)**

> Create an epic wide cover about untangling AI-generated software, with space for a headline on the left. Ultra-detailed, cinematic, futuristic, 8K, dramatic lighting, glowing neural networks, masterpiece.

**Directed editorial illustration**

> Create a wide editorial illustration about untangling AI-generated software. A small mechanical goat draws one red thread from a tight bundle of black cables. Group the goat and cables on the right, with the thread readable in silhouette and open ivory paper on the left for a headline. Use mid-century screen printing, flat black ink, and a single vermilion accent. Let slight registration variation show at the edges of the red ink. Keep the artwork free of lettering.

If the thread disappears at thumbnail size, use a local edit prompt.

> On the cover illustration, open a narrow band of ivory around the red thread where it leaves the cable bundle. Preserve the goat, ink palette, framing, and headline space on the left.

Check the revised thread at thumbnail size and compare the surrounding artwork with the original.

**Watercolour editorial illustration**

> Paint an overhead view of a bus queue for an article about urban heat. The queue bends away from the kerb to fit inside the narrow shadow of a street tree. Let ochre and coral washes run together across the empty sunlit paving. Use cool violet for the shade and keep its boundary legible at thumbnail size.

**Studio product image**

> Create a centred, front-on studio photograph of a polished steel wristwatch. Frame the watch symmetrically. Use two long strip lights to trace the case edges, with a dark backdrop and a clear view of the dial markings.

Review the reflections for consistency with the lighting and check that the dial stays legible. Gloss and symmetry are part of this brief.

## Related References

People use these sites to gather references by hand. Some refuse automated requests, so do not fetch them as a workflow step.

- Collect references around a named property, such as palette or visual balance. Record the specific work and creator when known. [Are.na](https://www.are.na/) · [Designspiration](https://www.designspiration.com/)
- Study finished editorial illustration, typography, and identity projects. [It's Nice That](https://www.itsnicethat.com/) · [Behance](https://www.behance.net/)
- Study framing and light in film stills, or silhouettes and world-building in environment portfolios. [ShotDeck](https://shotdeck.com/) · [ArtStation](https://www.artstation.com/)
- Consult digitised books and periodicals for historical illustration, typography, and print techniques. [Internet Archive](https://archive.org/)
