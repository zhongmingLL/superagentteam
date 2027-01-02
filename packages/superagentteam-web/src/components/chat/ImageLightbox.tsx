import { useEffect } from "react";
import { createPortal } from "react-dom";

// F149: full-screen image lightbox for chat images (media_gallery + attachments).
// Click backdrop / close button / ESC to dismiss; "查看原图" opens the raw URL.
export interface LightboxImage {
	url: string;
	alt?: string;
	caption?: string;
}

export interface ImageLightboxProps {
	image: LightboxImage | null;
	onClose(): void;
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
	useEffect(() => {
		if (!image) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.body.style.overflow = previousOverflow;
		};
	}, [image, onClose]);

	if (!image) return null;
	const label = image.alt ?? image.caption ?? "";
	const caption = image.caption ?? image.alt;
	return createPortal(
		<div className="st-lightbox" role="dialog" aria-modal="true" aria-label="图片预览">
			<div className="st-lightbox-backdrop" onClick={onClose} />
			<figure className="st-lightbox-figure">
				<img className="st-lightbox-img" src={image.url} alt={label} />
				{caption ? <figcaption className="st-lightbox-caption">{caption}</figcaption> : null}
			</figure>
			<div className="st-lightbox-actions">
				<a className="st-lightbox-raw" href={image.url} target="_blank" rel="noreferrer">
					查看原图 ↗
				</a>
				<button type="button" className="st-lightbox-close" aria-label="关闭预览" onClick={onClose}>
					✕
				</button>
			</div>
			<div className="st-lightbox-hint">ESC 或点击背景关闭</div>
		</div>,
		document.body,
	);
}
