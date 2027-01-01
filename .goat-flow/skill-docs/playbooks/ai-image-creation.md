---
goat-flow-reference-version: "1.22.0"
---
# AI Image Creation

Use this to write an image prompt, or to generate, edit or review an image. Judge the result against the brief and the place where people will see it.

## Availability Check

No single command proves that you can make images. Start from what the user wants:

- **A prompt or art direction.** This needs no image tool. Return a ready-to-use prompt with the inputs and settings it needs.
- **A review.** Open the image and use the [Visual Quality Gate](#visual-quality-gate). If you cannot open it, ask for a copy that you can.
- **A new or edited image.** Use an image tool or skill the harness lists. Otherwise, run an image script the project documents, exactly as written. If there is neither, return the prompt and say what is missing. If the tool or model the project names fails, report its error and name any substitute before you use it.

A guard that blocks a command naming a secrets file does not make the project's script unavailable. Read its settings example for the supported way to run it, and never work around the guard.

## Project Authority

The brief and the project's visual standards decide style, identity, asset use and delivery. When no project standard covers a point, use this playbook's defaults. Active instructions and the authoritative project hierarchy stay in control. Project conventions and these defaults cannot override safety, accepted architecture, asset permissions, verified facts, evidence requirements or verification gates.

## Make or edit an image

1. **List the must-haves.** These are the subject, exact text, crop, size, format, transparency and anything an edit must keep. Note how many there are of anything people will count, such as fingers, windows or the covers in a series. Make the other choices yourself from the placement and project style. Ask only when the answer would change the subject or the deliverable.
2. **Check what you may upload and show.** Permission to edit a project image is not permission to send it to an outside service. Unless the brief or project already allows it, ask before you depict a real person, a brand or someone else's character, or upload an image that is private, for internal use or licensed from someone else. If people could take the result for a real photo or screenshot, tell the user to label it as an illustration.
3. **Pick one clear idea.** Show an action, relationship or viewpoint that belongs to this brief. If the image could illustrate fifty other briefs, change the idea before the rendering.
4. **Write the prompt.** Describe the subject, framing, medium and light. Name each colour and where it goes. Say how many there are of each feature and where each one goes, such as `one tall window on the far-left wall`. Give every glow and shadow a source. Describe a style by its line, texture, palette and light, not by the name of an artist, game or franchise. Reserve space for any text that goes on top. For an edit, say what to change first, then what must stay the same. Replace vague praise such as `masterpiece` with something people can see, and rule out the filler this subject attracts, such as invented symbols or clutter on every surface. Use the tool's own settings for size, format and transparency where it has them.
5. **Generate one image first,** unless the user asked for more. Save every attempt under a new name, such as `cover-v1.png` then `cover-v2.png`, so the last good version survives. Keep the prompt and settings that made each one.
6. **Check it, then fix the worst problem.** Use the [Visual Quality Gate](#visual-quality-gate) and check again after each fix. After three attempts at the same problem, or two when the problem is position, scale or layout, change the prompt, the input or the method once. If that fails too, stop.
7. **Deliver the file** to the requested place in the requested format. A file left in a tool's cache folder is not delivered. If a required check failed or could not run, call the image provisional and name that check.

**Add exact text, logos, charts and diagrams with a layout tool.** Generate the artwork without lettering, then place the verified text or logo with a design tool, HTML or FFmpeg. When the words belong in the scene, such as a shop sign, quote them exactly in the prompt and say where they go. If a vector file already exists, edit that file instead.

**Do not trust a generated edit to leave the rest alone.** It can shift the whole frame. When the other pixels must stay identical, paste the changed area over the original, save without compression loss, compare the pixels outside the edit and report how many differ. FFmpeg's `overlay` filter changes colours slightly unless you set it to RGB.

**Give each reference image one job.** Say which image sets the layout, which sets the identity of a person, creature or object, and which sets the finish: line, texture, palette and light. Put the image to change first. When a reference shows several people or creatures, say which one belongs in the result.

**When position matters, supply a layout guide.** Make a plain image that blocks out where things go, in the colours and materials you want, and pass it as the layout reference. Keep labels, rulers and measurements out of it, because an image model can copy them into the result. When one image must serve several crops, find the area every crop keeps and put the subject and anything people must see inside it.

**For a set, settle one image before making the rest.** List what every image must share, such as palette, line weight, light direction and how large the subject sits in the frame, and what may change. Make one image and check it at the size people will see it. Then pass it as the finish reference for the others, with the shared list in every prompt.

For OpenAI image models, the [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting) covers settings, reference images and exact text. For Gemini image models, open the [Google DeepMind image prompt guide](https://deepmind.google/models/nano-banana/prompt-guide/) for prompt wording, exact text and aspect ratios.

## Anatomical and architectural coherence

A figure (a person or creature) or a built place is coherent when every part joins the rest and something carries every load. When the image shows either, state these points in the prompt, then trace each one through the result. A glance can miss a sixth finger or a post that holds up nothing.

**Anatomical coherence: a person or creature**

Trace every figure, including small ones at the back.

- **Body plan.** Say how many arms, legs, fingers, eyes, horns or wings this design has and which exaggerations are deliberate. When an approved reference sheet or clear pose exists, pass it as the identity reference.
- **Connections.** Trace each limb, wing or fin from the body to its tip according to the species or design. For a person, follow each arm from shoulder through elbow to fingertips and each leg from hip through knee to toes. Check for extra digits, fused limbs or features that switch sides.
- **Joints and weight.** Each joint bends the way its hinge allows. Matching limbs match in length, and none stretches to reach what it touches. Something carries the weight, such as a planted foot, a seat or a hand on a rail.
- **Grip.** Where a hand holds something, the thumb and curled fingers show which way the hand faces. Follow each sleeve to where it touches the object.
- **Outline.** Ignore the detail inside the outline. Can you still tell which way the figure faces and what it is doing?

**Architectural coherence: a room, building or street**

A viewer should be able to say from the picture what lies behind each door and what holds up each floor.

- **Purpose.** Say what the place is for and who uses it before you list decoration.
- **Support.** Follow each roof, floor and balcony down through beam and post to the ground. A post that carries nothing or a beam that ends in the air is a defect. Draw trim lighter than structure, because a window frame as heavy as a post reads as another post.
- **Scale.** Size doors, steps, handles, rails and furniture against a person in the scene.
- **Ways through.** Each door meets the floor and leads somewhere. Stairs have headroom and reach a landing.
- **Light.** Follow each pool of light and each shadow back to a window, lamp or opening. Daylight below ground needs an opening you can see.
- **Windows.** Check what lies beyond each window, whether it faces another room or the outdoors. The same view should continue across adjacent windows, with a level horizon or waterline.
- **Repeats.** Count columns, arches, windows and light sources against the prompt, and look for a doubled one where two panels or tiles meet. A landmark appears once.
- **Materials.** A surface changes material for a reason, and wear sits where hands and feet touch.

For a surreal or impossible subject, break one rule on purpose and keep the others true, so the break reads as intended.

Before you call something a defect, check the other explanation. A foreshortened arm still reaches its own hand, and a leg hidden behind a table still leaves from the expected hip. Then give each finding one verdict:

- **Defect.** Name the part, the side and the connection that breaks.
- **Intended.** The brief or the reference explains it, as with the second pair of arms on a four-armed creature.
- **Unclear.** You cannot see the feature well enough to judge. Keep the verdict open and ask for a clearer view or a closer crop.

## Visual Quality Gate

Open the final file at the size and crop people will see. Then zoom in on lettering, edges and large plain areas such as sky.

- **Must-haves.** Is each one there? Compare text, numbers and logos with the source, character by character. Count what the brief counted.
- **Idea.** Would someone who has not read the prompt understand it?
- **Composition.** Does the eye land in the right place, and does it still work at the smallest size it will be shown? Is the space kept for text still plain enough to read text on? Cut the image to every crop it must serve and check each one.
- **Realism.** Where it matters, look at hands, faces, shadows, reflections, perspective and repeated shapes. For a person, creature, room or building, trace the checks in [Anatomical and architectural coherence](#anatomical-and-architectural-coherence).
- **File.** Read the actual width, height and format. For a transparent image, check the edges on light and dark backgrounds, and confirm the empty areas are transparent, including gaps the subject encloses. A file can carry an alpha channel and still be fully opaque.
- **Set.** View a series side by side. Hold it back if one image breaks a feature they should all share. Then open each image on its own, because a sheet of thumbnails hides defects.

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
| Extra, fused or missing fingers or limbs | State the body plan in the prompt. To repair one hand, edit only that area and paste it over the original |
| A doubled column, window or light source | Give the count and place of each in the prompt, then check where panels or tiles meet |

## Example prompt

This illustrative prompt is for a wide article cover about untangling AI-generated software, with space on the left for a headline.

> Create a wide editorial illustration about untangling AI-generated software. A small mechanical goat draws one red thread from a tight bundle of black cables. Group the goat and cables on the right, with the thread readable in silhouette and open ivory paper on the left for a headline. Use mid-century screen printing, flat black ink, and a single vermilion accent. Keep the artwork free of lettering.

Avoid a prompt like this one, which names no action, place or colour:

> Create an epic wide cover about untangling AI-generated software. Ultra-detailed, cinematic, futuristic, 8K, dramatic lighting, glowing neural networks, masterpiece.
