import { useEffect } from "react";
import { createPortal } from "react-dom";

// F149: full-screen image lightbox for chat images (media_gallery + attachments).
// Click backdrop / close button / ESC to dismiss; "查看原图" opens the raw URL.
// 2027-01-02 bugfix: optional multi-image browsing (arrows + ←/→ + counter).
export interface LightboxImage {
	url: string;
	alt?: string;
	caption?: string;
}

export interface ImageLightboxProps {
	image: LightboxImage | null;
	onClose(): void;
	/** Multi-image browsing (gallery): full ordered list + current index. */
	images?: LightboxImage[];
	index?: number;
	onIndexChange?(index: number): void;
}

export function ImageLightbox({ image, onClose, images, index, onIndexChange }: ImageLightboxProps) {
	const gallery = images !== undefined && images.length > 1 ? images : undefined;
	const activeIndex =
		gallery !== undefined && typeof index === "number" && index >= 0 && index < gallery.length ? index : 0;
	const current = gallery !== undefined ? gallery[activeIndex] : image;

	useEffect(() => {
		if (!image) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				onClose();
				return;
			}
			if (!gallery) return;
			if (event.key === "ArrowLeft" && activeIndex > 0) onIndexChange?.(activeIndex - 1);
			if (event.key === "ArrowRight" && activeIndex < gallery.length - 1) onIndexChange?.(activeIndex + 1);
		};
		document.addEventListener("keydown", onKeyDown);
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.body.style.overflow = previousOverflow;
		};
	}, [image, onClose, gallery, activeIndex, onIndexChange]);

	if (!image || !current) return null;
	const label = current.alt ?? current.caption ?? "";
	const caption = current.caption ?? current.alt;
	return createPortal(
		<div className="st-lightbox" role="dialog" aria-modal="true" aria-label="图片预览">
			<div className="st-lightbox-backdrop" onClick={onClose} />
			{gallery ? (
				<>
					<button
						type="button"
						className="st-lightbox-arrow st-lightbox-prev"
						aria-label="上一张"
						disabled={activeIndex <= 0}
						onClick={() => onIndexChange?.(activeIndex - 1)}
					>
						‹
					</button>
					<button
						type="button"
						className="st-lightbox-arrow st-lightbox-next"
						aria-label="下一张"
						disabled={activeIndex >= gallery.length - 1}
						onClick={() => onIndexChange?.(activeIndex + 1)}
					>
						›
					</button>
				</>
			) : null}
			<figure className="st-lightbox-figure">
				<img className="st-lightbox-img" src={current.url} alt={label} />
				{gallery || caption ? (
					<figcaption className="st-lightbox-caption">
						{gallery ? (
							<span className="st-lightbox-counter">{`${activeIndex + 1} / ${gallery.length}`}</span>
						) : null}
						{gallery && caption ? (
							<span className="st-lightbox-sep" aria-hidden="true">
								·
							</span>
						) : null}
						{caption ? <span className="st-lightbox-caption-text">{caption}</span> : null}
					</figcaption>
				) : null}
			</figure>
			<div className="st-lightbox-actions">
				<a className="st-lightbox-raw" href={current.url} target="_blank" rel="noreferrer">
					查看原图 ↗
				</a>
				<button type="button" className="st-lightbox-close" aria-label="关闭预览" onClick={onClose}>
					✕
				</button>
			</div>
			<div className="st-lightbox-hint">
				{gallery ? "← → 切换 · ESC 或点击背景关闭" : "ESC 或点击背景关闭"}
			</div>
		</div>,
		document.body,
	);
}
