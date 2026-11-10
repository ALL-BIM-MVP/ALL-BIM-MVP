"""Extractor exclusivo de Costos BIM.

Costos no comparte la clasificación del pipeline de Metrados: sus partidas
se leen únicamente desde el PropertySet ``Construcción`` del IFC. Esto evita
que otros psets o la clasificación por norma cambien el resultado de Costos.
"""

import argparse
import json
import sys
import unicodedata
from pathlib import Path

import ifcopenshell
from ifcopenshell.util.element import get_psets


def normalizar_nombre(valor):
    texto = unicodedata.normalize("NFKD", str(valor or ""))
    texto = "".join(caracter for caracter in texto if not unicodedata.combining(caracter))
    return "".join(caracter for caracter in texto.upper() if caracter.isalnum())


def texto(valor):
    if valor is None or isinstance(valor, (dict, list, tuple)):
        return None
    resultado = str(valor).strip()
    return resultado or None


def numero(valor):
    try:
        resultado = float(str(valor).replace(",", "."))
        return resultado if resultado >= 0 else None
    except (TypeError, ValueError):
        return None


def pset_construccion(psets):
    for nombre, propiedades in psets.items():
        if normalizar_nombre(nombre) == "CONSTRUCCION":
            return {
                normalizar_nombre(clave): valor
                for clave, valor in propiedades.items()
            }
    return None


def valor_propiedad(propiedades, nombre, indice):
    return propiedades.get(normalizar_nombre(f"CSRT-{nombre}{indice}"))


def valor_fuente(psets, regla):
    property_set = normalizar_nombre(regla.get("property_set"))
    property_name = normalizar_nombre(regla.get("property_name"))
    for nombre, propiedades in psets.items():
        if normalizar_nombre(nombre) != property_set:
            continue
        for clave, valor in propiedades.items():
            if normalizar_nombre(clave) == property_name:
                return numero(valor)
    return 0.0


def extraer_archivo(ruta, reglas=None):
    modelo = ifcopenshell.open(str(ruta))
    elementos = []
    omitidos_sin_construccion = 0
    catalogo = {}
    reglas_por_partida = {
        normalizar_nombre(regla.get("partida")): regla
        for regla in (reglas or [])
        if regla.get("partida")
    }

    for elemento in modelo.by_type("IfcProduct"):
        if elemento.is_a("IfcOpeningElement") or elemento.is_a("IfcSpace"):
            continue
        psets = get_psets(elemento, psets_only=True)
        for nombre, propiedades in psets.items():
            nombres = catalogo.setdefault(nombre, set())
            nombres.update(clave for clave in propiedades if clave != "id")

        propiedades = pset_construccion(psets)
        if propiedades is None:
            omitidos_sin_construccion += 1
            continue

        express_id = elemento.id()
        global_id = texto(getattr(elemento, "GlobalId", None))
        if not global_id:
            continue
        tag = texto(getattr(elemento, "Tag", None))
        element_id = int(tag) if tag and tag.isdigit() else None

        for indice in range(1, 8):
            responsable = texto(valor_propiedad(propiedades, "Responsable", indice))
            partida = texto(valor_propiedad(propiedades, "Partida", indice))
            if not responsable or not partida:
                continue

            regla = reglas_por_partida.get(normalizar_nombre(partida))
            elementos.append({
                "express_id": express_id,
                "global_id": global_id,
                "element_id": element_id,
                "group_index": indice,
                "parameter_prefix": "CSRT",
                "responsable": responsable,
                "partida": partida,
                "descripcion": texto(valor_propiedad(propiedades, "DescripcionPartida", indice)) or "",
                "unidad": texto(valor_propiedad(propiedades, "Unidad", indice)),
                "metrado": valor_fuente(psets, regla) if regla else 0.0,
                "fecha_inicio": texto(valor_propiedad(propiedades, "FechaInicio", indice)),
                "fecha_fin": texto(valor_propiedad(propiedades, "FechaFin", indice)),
                "protocolo": (
                    texto(valor_propiedad(propiedades, "ProtocoloCalidad", indice))
                    or texto(valor_propiedad(propiedades, "ProtocoloLocalidad", indice))
                ),
                "fecha_aprobacion": (
                    texto(valor_propiedad(propiedades, "FechaAprobacionProtocolo", indice))
                    or texto(valor_propiedad(propiedades, "FechaAprobacionDeProtocolo", indice))
                ),
            })

    return {
        "elements": elementos,
        "diagnostics": {
            "elements_scanned": len(modelo.by_type("IfcProduct")),
            "elements_without_construction_pset": omitidos_sin_construccion,
            "construction_elements": len({row["express_id"] for row in elementos}),
        },
        "property_catalog": [
            {"property_set": nombre, "property_names": sorted(nombres)}
            for nombre, nombres in sorted(catalogo.items())
        ],
    }


def main():
    parser = argparse.ArgumentParser(description="Extrae partidas de Costos desde Construcción")
    parser.add_argument("ifc_path", type=Path)
    parser.add_argument("--rules", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()

    try:
        reglas = json.loads(args.rules.read_text(encoding="utf-8")) if args.rules else []
        resultado = extraer_archivo(args.ifc_path, reglas)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(resultado, ensure_ascii=False), encoding="utf-8")
    except Exception as error:  # pragma: no cover - el mensaje llega al endpoint
        print(f"Error extrayendo Costos desde Construcción: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
