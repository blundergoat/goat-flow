---
goat-flow-reference-version: "1.22.0"
---
# AI Image Creation

Use this to write an image prompt, or to generate, edit or review an image. Judge the result against the brief and the place where people will see it.

## Availability Check

No single command proves that you can make images. Start from what the user wants:

- **A prompt or art direction.** This needs no image tool. Return a ready-to-use prompt with the inputs and settings it needs.
- **A review.** Open the image and use the [Visual Quality Gate](#visual-quality-gate). If you cannot open it, ask for a copy that you can.
- **A new or edited image.** Use an image tool or skill the harness lists. Otherwise, run an image script the project documents, exactly as written. If there is neither, return the prompt and say what is missing.

A guard that blocks a command naming a secrets file does not make the project's script unavailable. Read its settings example for the supported way to run it, and never work around the guard.

## Project Authority

The brief and the project's visual standards decide style, identity, asset use and delivery. When no project standard covers a point, use this playbook's defaults. Active instructions and the authoritative project hierarchy stay in control. Project conventions and these defaults cannot override safety, accepted architecture, asset permissions, verified facts, evidence requirements or verification gates.

## Make or edit an image

1. **List the must-haves.** These are the subject, exact text, crop, size, format, transparency and anything an edit must keep. Make the other choices yourself from the placement and project style. Ask only when the answer would change the subject or the deliverable.
2. **Check what you may upload and show.** Permission to edit a project image is not permission to send it to an outside service. Unless the brief or project already allows it, ask before you depict a real person, a brand or someone else's character, or upload an image that is private, for internal use or licensed from someone else. If people could take the result for a real photo or screenshot, tell the user to label it as an illustration.
3. **Pick one clear idea.** Show an action, relationship or viewpoint that belongs to this brief. If the image could illustrate fifty other briefs, change the idea before the rendering.
4. **Write the prompt.** Describe the subject, framing, medium and light. Name each colour and where it goes. Reserve space for any text that goes on top. For an edit, say what to change first, then what must stay the same. Replace vague praise such as `masterpiece` with something people can see. Use the tool's own settings for size, format and transparency where it has them.
5. **Generate one image first,** unless the user asked for more. Save every attempt under a new name, such as `cover-v1.png` then `cover-v2.png`, so the last good version survives.
6. **Check it, then fix the worst problem.** Use the [Visual Quality Gate](#visual-quality-gate) and check again after each fix. After three attempts at the same problem, change the prompt, the input or the method once. If that fails too, stop.
7. **Deliver the file** to the requested place in the requested format. A file left in a tool's cache folder is not delivered. If a required check failed or could not run, call the image provisional and name that check.

**Add exact text, logos, charts and diagrams with a layout tool.** Generate the artwork without lettering, then place the verified text or logo with a design tool, HTML or FFmpeg. When the words belong in the scene, such as a shop sign, quote them exactly in the prompt and say where they go. If a vector file already exists, edit that file instead.

**Do not trust a generated edit to leave the rest alone.** It can shift the whole frame. When the other pixels must stay identical, paste the changed area over the original, save without compression loss and compare the pixels outside the edit. FFmpeg's `overlay` filter changes colours slightly unless you set it to RGB.

For OpenAI image models, the [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting) covers settings, reference images and exact text. For Gemini image models, open the [Google DeepMind image prompt guide](https://deepmind.google/models/nano-banana/prompt-guide/) for prompt wording, exact text and aspect ratios.

## Visual Quality Gate

Open the final file at the size and crop people will see. Then zoom in on lettering, edges and large plain areas such as sky.

- **Must-haves.** Is each one there? Compare text, numbers and logos with the source, character by character.
- **Idea.** Would someone who has not read the prompt understand it?
- **Composition.** Does the eye land in the right place, and does it still work at the smallest size it will be shown?
- **Realism.** Where it matters, look at hands, faces, shadows, reflections, perspective and repeated shapes.
- **File.** Read the actual width, height and format. For a transparent image, check the edges on light and dark backgrounds.
- **Set.** View a series side by side. Hold it back if one image breaks a feature they should all share.

Say what you checked and what you could not. If you made the image, call this a self-review. For exact text, a likeness or an edit that should look natural, get a second look where you can, from a person or a sub-agent that sees only the brief, the image and anything it must match.

When the user asked for a review, give each finding as the area, what is wrong, why it matters for the brief and the smallest fix.

## Common problems

| Problem | What to do |
|---|---|
| Waxy skin, plastic surfaces, heavy glow or colour | Describe the real material and light source. Keep gloss or neon when the brief asks for it |
| A busy background competes with the subject | Simplify the area around the subject and give the subject more contrast |
| A stock pose or a glowing "AI" motif | Give the subject a specific action in a specific place |
| An edit changed something else | Go back to the last good version and ask for a smaller change, or paste the changed area over the original |
| A logo or app icon does not read when small | Use one simple shape that works in a single colour, then redraw the chosen design as a vector file |
| Only some images in a set worked | Keep the good ones, retry the others and name any that are missing |

## Example prompt

This illustrative prompt is for a wide article cover about untangling AI-generated software, with space on the left for a headline.

> Create a wide editorial illustration about untangling AI-generated software. A small mechanical goat draws one red thread from a tight bundle of black cables. Group the goat and cables on the right, with the thread readable in silhouette and open ivory paper on the left for a headline. Use mid-century screen printing, flat black ink, and a single vermilion accent. Keep the artwork free of lettering.

Avoid a prompt like this one, which names no action, place or colour:

> Create an epic wide cover about untangling AI-generated software. Ultra-detailed, cinematic, futuristic, 8K, dramatic lighting, glowing neural networks, masterpiece.
