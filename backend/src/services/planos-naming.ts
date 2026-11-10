export interface PlanosNameMetadata {
    zone: string | null;
    level: string | null;
    drawingNumber: string | null;
}

const EMPTY_METADATA: PlanosNameMetadata = {
    zone: null,
    level: null,
    drawingNumber: null,
};

export const parsePlanosName = (filename: string): PlanosNameMetadata => {
    const basename = filename.replace(/\.pdf$/i, "").trim();
    const tokens = basename.split(/[\s_.-]+/).filter(Boolean);

    if (tokens.length < 8) return { ...EMPTY_METADATA };

    const [project, phase, author, discipline, type, zone, level, drawingNumber] = tokens;
    const hasNomenclature = [project, phase, author, discipline, type]
        .every((token) => /^[A-Z0-9]{1,12}$/i.test(token ?? ""));
    if (!hasNomenclature || !/^\d{1,2}[A-Z]$/i.test(zone ?? "")
        || !/^N\d{2,3}$/i.test(level ?? "") || !/^\d{1,6}$/i.test(drawingNumber ?? "")) {
        return { ...EMPTY_METADATA };
    }

    return {
        zone: zone!.toUpperCase(),
        level: level!.toUpperCase(),
        drawingNumber: drawingNumber!,
    };
};
