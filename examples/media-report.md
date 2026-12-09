# Media in a report

Images, GIFs and videos use plain Markdown. `hub.mjs add` copies the files into the report.

## A screenshot

![The new header on desktop](media/shot.png)

## A video

Plays in place: controls, no autoplay, the first frame as poster. ⤢ opens it full screen.

![A two second demo clip](media/clip.mp4)

## A GIF

![Loading animation](media/anim.gif)

## Image layouts

The size follows the position. This one sits in a sentence ![The header, small](media/shot.png) so it is a small preview.

| Screen | Shot |
|---|---|
| Header | ![Header in a table cell](media/shot.png) |

```images pair
![Before](media/shot.png)
![After](media/shot.png)
```

```images gallery
![Step 1](media/shot.png)
![Step 2](media/shot.png)
![Loading](media/anim.gif)
```

```images collapsed Extra proof
![Old header](media/shot.png)
![Old spinner](media/anim.gif)
```

A link also opens the viewer: [see the header screenshot](media/shot.png).

## In comments

Paste a screenshot (Cmd+V), drop files from Finder, or press 📎 in any comment, reply or Edit box.
The agent gets the file paths, so it can open the images.
