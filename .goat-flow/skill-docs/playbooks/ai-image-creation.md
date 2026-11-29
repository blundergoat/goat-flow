---
goat-flow-reference-version: "1.19.0"
---
# AI Image Creation

Use this playbook to art-direct, prompt, generate, edit, or review AI imagery. Judge creative choices against the brief and the placement where people will see the image.

## Availability Check

Choose the route from the requested deliverable. Art direction and prompt writing require no image generator.

- **Art direction only** — Return the concept, medium, and visual choices that matter for the placement. If the user wants options, explain what each would communicate.
- **Prompt only** — Return a ready-to-use prompt plus any required inputs and tool settings. Follow the new-image or edit instructions in [Art Direction and Generation](#art-direction-and-generation).
- **Review only** — Open the supplied image and use the [Visual Quality Gate](#visual-quality-gate). Return findings and suggested changes. If the asset is inaccessible, request an inspectable copy.
- **Generate or edit** — Check the installed image skill or project-approved integration using its documented availability procedure. Confirm support for the operation, inputs, output settings, and retrieval. Follow the full workflow. If the requested operation is unavailable, return a prompt with the required inputs and settings, and name the missing capability. [OpenAI ImageGen skill](https://github.com/openai/skills/blob/main/skills/.system/imagegen/SKILL.md)

## Project Authority

The brief and project visual standards govern creative intent, identity, asset use, and delivery requirements. If no project direction covers a decision, use this playbook's defaults. Active instructions remain controlling. Project conventions and playbook defaults cannot override safety, accepted architecture, asset permissions, verified facts, evidence requirements, or verification gates.

## Intent and Boundary

Make a clear visual choice about what the image communicates and how it does so. Preserve the brief's subject, required content, and chosen aesthetic. Judge the image against its intended medium and use.

Use generation for imagery that benefits from photographic, illustrative, or other raster treatment. For an existing vector asset, edit the source when the result needs scalable geometry or controlled spacing. Build exact diagrams, charts, and labels from verified source content with the appropriate diagram, plotting, or layout tool. A generated concept can inform a production asset.

## Art Direction and Generation

1. **Read the brief.** Identify the purpose, audience, subject, desired effect, and placement. Separate requirements such as crop, aspect ratio, dimensions, copy space, exact text, transparency, or preserved features from decisions the brief leaves open. Resolve ambiguity that would materially change the subject, direction, or deliverable. Use the placement and project style for routine choices.
2. **Identify the inputs.** Inspect supplied images when accessible. Name the edit target and each reference's role, such as product geometry, layout, or light. Translate an artist reference into visible traits such as brushwork or colour. For a specific person, character, or brand, follow applicable project and provider rules for depicting them. Use the tool's matching reference control where available. Request a missing image when it is essential to making or checking the edit. For a series, identify which features carry across images and which may vary. [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting) · [Midjourney Style Reference](https://docs.midjourney.com/hc/en-us/articles/32180011136653-Style-Reference)
3. **Choose a concept and medium.** For conceptual imagery, identify what changes, what depends on what, or where the tension lies. Choose an action, relationship, or viewpoint that makes it visible. Select the medium and palette for this idea and the project's visual identity. For a faithful depiction, use supplied or verified details and identify an illustrative reconstruction when viewers could mistake it for documentary evidence. For a narrow edit, carry the original art direction straight into the edit prompt.
4. **Set composition, colour, and light.** Frame the subject for the intended crop and place any copy where it will be readable. Use scale, contrast, edges, and detail to guide attention. For an all-over pattern or abstract field, decide how the eye should move across the frame. Choose a palette and tonal range for the brief. Where physical realism matters, let shadows, reflections, and surface variation follow from the light sources and materials.
5. **Write the prompt.** For a new image, describe the subject, framing, medium, and distinguishing details. For a photograph, specify the camera position, light source, or plane of focus when it affects what the viewer sees. Use a specific exclusion when it protects a requirement or corrects an observed defect. For an edit, lead with the target, the change and its extent, and the features to preserve. Quote required lettering exactly and give its placement. If copy will be added in layout, specify the space to reserve. Use documented output controls for size, format, and transparency where supported. [OpenAI prompting reference](https://github.com/openai/skills/blob/main/skills/.system/imagegen/references/prompting.md) · [Google DeepMind image prompt guide](https://deepmind.google/models/gemini-image/prompt-guide/) · [Midjourney Prompt Basics](https://docs.midjourney.com/hc/en-us/articles/32023408776205-Prompt-Basics)
6. **Generate, inspect, and deliver.** Honour the requested image count. When the count is open, start with one unless comparing two drafts would resolve a creative choice within the time and generation budget. Vary a meaningful decision such as viewpoint and hold shared requirements fixed across variants. Compare an edit with the original for both the requested change and the protected features. Apply the [Visual Quality Gate](#visual-quality-gate) to the final export. Return the requested format and save it to any specified destination. If a required check fails or is pending, mark the image provisional and name the check.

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
| Logo | Distinct silhouette, legibility at small sizes, monochrome performance, and scalable geometry |
| Blog cover | A concept tied to the article, a recognisable thumbnail, and a crop that preserves the focal point and copy space |

## Visual Quality Gate

Open the supplied image for a review or the final export for delivery. Check it at the intended display size and crop, including any overlay or background. Inspect detail at native resolution for cutout edges, lettering, or a suspected defect. If only a preview is available, report what it shows and identify checks that require the original file.

- **Brief and concept** — Does the image communicate the intended idea to the audience? Are required subjects, copy, and brand features present and correct?
- **Composition** — Does the eye land where intended? Do the crop, subject scale, hierarchy, and negative space work in the target placement?
- **Coherence** — Do abstraction, mark making, light, materials, perspective, proportions, and object interactions hold together for the chosen medium? Check anatomy, shadows, reflections, and repeated shapes where they matter.
- **Production fit** — Compare required text, numbers, and source features with the brief or reference. Check the file's actual dimensions and format against the delivery requirements. For a cutout, verify that the intended background pixels are transparent and inspect the edges against light and dark backgrounds.

For a review, state what you inspected. For each finding, name the affected area, visible defect, effect on the brief, and smallest correction. If the image meets the brief, say which checks support that judgement. Identify your inspection of an image you generated as self-review. When audience interpretation matters, a user pick or an authorised independent review can help. Give the reviewer the brief, the image, and any references needed to judge fidelity. Let them interpret the image before explaining the concept.

When revising, correct the most important defect and recheck protected features. If the same defect persists, change the prompt, input, or production method before another attempt. Stop when the required checks pass or further correction is infeasible.

## Troubleshooting

| Problem | Next action |
|---|---|
| The output is polished but could illustrate many unrelated briefs | Keep the requirements and change the central action, relationship, or viewpoint before changing rendering details. |
| The image fails at thumbnail size or the placement crops the subject | Adjust the subject scale, framing, and copy space for the actual target. Review the crop again. |
| The edit changes identity, artwork, or layout beyond the requested region | Restart from the last good input and narrow the edit. If surrounding pixels must match exactly, composite the changed region over the original, export losslessly, and compare pixels outside the edit. |
| Exact type, a logo, or a diagram drifts | Place verified text, supplied assets, or diagram geometry in the final layout using the source tool and recheck the rendered result. |

## Prompt Examples

These illustrative prompts show the expected input shape. The first pair addresses a wide article cover about untangling AI-generated software, with space on the left for a headline.

**Generic direction**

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

## Comparing the Guidance

To evaluate the playbook, compare it with the previous workflow on the same briefs. Keep the model, output settings, references, and attempt budget comparable. Give reviewers the original brief and randomised outputs at the intended size without identifying the workflow. Check brief fit and medium coherence, and allow ties in preference. Include briefs that call for gloss, symmetry, or neon to detect overcorrection. Report results per brief and note if unrelated briefs converge on the same palette, medium, or composition.

## Related References

- Collect references around a named property, such as palette or visual balance. Record the specific work and creator when known, and use images the project can give to its generation tool. [Are.na](https://www.are.na/) · [Designspiration](https://www.designspiration.com/)
- Study finished editorial illustration, typography, and identity projects. [It's Nice That](https://www.itsnicethat.com/) · [Behance](https://www.behance.net/)
- Study framing and light in film stills, or silhouettes and world-building in environment portfolios. [ShotDeck](https://shotdeck.com/) · [ArtStation](https://www.artstation.com/)
- Consult digitised books and periodicals for historical illustration, typography, and print techniques. [Internet Archive](https://archive.org/)
- For optional examples of camera choices and material descriptions, consult these community skills. Select the details that serve the brief. [Art Direction](https://github.com/bhaumikkaji/art-direction) · [Image Generation Enhanced](https://raw.githubusercontent.com/skillatlas/skills/main/skills/image-generation-enhanced/SKILL.md)
