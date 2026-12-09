# normalize.py
#
# Reemplaza construir_jerarquia() + exportar_json() de core.py. En vez
# de un árbol anidado por nivel/espacio (presentación para Excel), arma
# el JSON plano alineado 1:1 a las tablas de la BD (ver contrato en el
# plan / docs). Nada de metrados_bruto/huecos/aristas por elemento acá
# — eso ya se usó y se descartó en classify.py, no se serializa.
import re

from .config import CLAVE_SIN_ESPECIALIDAD, CLAVE_FUERA_DE_NORMA
from .extraction import extraer_element_id, extraer_propiedades_single_value, normalizar_codigo


def _registrar_partida(partidas, code, parent_code, description, unit):
    existente = partidas.get(code)
    if existente is None:
        # sort_order provisorio = orden de registro (depende del orden en
        # que ifcopenshell recorre los elementos, básicamente arbitrario)
        # — se recalcula al final en _ordenar_partidas() según el código,
        # no queda así.
        partidas[code] = {
            "code": code,
            "parent_code": parent_code,
            "description": description,
            "unit": unit,
            "sort_order": len(partidas),
        }
        return
    # Un código puede materializarse primero como ancestro/carpeta
    # (unit=None, de paso mientras se registran los ancestros de otro
    # elemento) y más tarde resolverse como la partida real con unidad.
    if unit is not None and existente["unit"] is None:
        existente["unit"] = unit
        existente["description"] = description


def _registrar_ancestros_norma(partidas, tup, norma_index):
    """Materializa tup y todos sus ancestros (raíz -> tup) como
    partidas/carpetas, devuelve el código de tup (o None si tup no está
    en la norma)."""
    padre_code = None
    for i in range(1, len(tup) + 1):
        sub_tup = tup[:i]
        entrada = norma_index.get(sub_tup)
        if entrada is None:
            break
        unit = entrada.get("unidad") if entrada["tipo"] == "partida" else None
        _registrar_partida(partidas, entrada["codigo"], padre_code, entrada["descripcion"], unit)
        padre_code = entrada["codigo"]
    return padre_code


_DESCRIPCION_CONTENEDOR = {
    CLAVE_SIN_ESPECIALIDAD: "Elementos sin especialidad activa",
    CLAVE_FUERA_DE_NORMA: "Elementos fuera de norma",
}


def _clave_orden(code):
    """OE.1 antes que OE.1.1, OE.1.1 antes que OE.1.2, OE.1.2 antes que
    OE.2 — comparar tuplas de enteros logra esto solo: (1,) < (1,1) <
    (1,2) < (2,), porque una tupla más corta que es prefijo de otra
    siempre es "menor". Los contenedores especiales (sin especialidad/
    fuera de norma) no tienen formato OE.x.x, van al final, ordenados
    entre ellos por su código."""
    tup = normalizar_codigo(code)
    if tup:
        return (0, tup, "")
    return (1, (), code)


def _ordenar_partidas(partidas):
    """Reordena por código (jerárquico, no por orden de aparición en el
    IFC, que es básicamente arbitrario) y reasigna sort_order 0..n-1 en
    ese orden."""
    ordenadas = sorted(partidas.values(), key=lambda p: _clave_orden(p["code"]))
    for i, p in enumerate(ordenadas):
        p["sort_order"] = i
    return ordenadas


def _es_codigo_norma(code):
    """Solo los códigos OE.* se expanden contra el árbol de la norma.

    Los códigos configurados por el usuario pueden contener puntos, por
    ejemplo ``C-02.03.02.01``. No deben interpretarse como si fueran
    ``OE.03.02.01`` porque entonces el código de la partida y el código del
    elemento quedan distintos y el vínculo del metrado se pierde.
    """
    return bool(re.fullmatch(r"OE(?:\.\d+)+", str(code or "").strip(), re.IGNORECASE))


def normalizar(elementos, norma_index, schema_version, incluir_propiedades=True):
    """elementos: salida de classify.clasificar_elementos() (+ los
    reasignados de reasignar_sin_clasificacion, si corresponde), ya
    concatenados en una sola lista."""
    partidas = {}
    metrado_elements = []
    elements = []
    seen_express_ids = set()

    property_definitions = set()
    property_values = set()
    element_property_map = {}

    for elem in elementos:
        express_id = elem["express_id"]

        if express_id not in seen_express_ids:
            seen_express_ids.add(express_id)
            el = elem["el"]
            elements.append({
                "express_id": express_id,
                "global_id": getattr(el, "GlobalId", None),
                "tag": elem["tag"],
                "ifc_type": el.is_a(),
                "name": getattr(el, "Name", None),
                "level_name": elem["storey"],
                "space_name": elem["space"],
            })
            if incluir_propiedades:
                for prop_key, prop_value in elem["propiedades"].items():
                    if "::" in prop_key:
                        property_set, prop_name = prop_key.split("::", 1)
                    else:
                        property_set, prop_name = "", prop_key
                    val_str = str(prop_value)
                    property_definitions.add((property_set, prop_name))
                    property_values.add((property_set, prop_name, val_str))
                    element_property_map.setdefault(express_id, set()).add((property_set, prop_name, val_str))

        if elem["tipo"] == "partida":
            tup_base = (
                normalizar_codigo(elem["codigo_base"])
                if _es_codigo_norma(elem["codigo_base"])
                else ()
            )
            if tup_base:
                # Código con estructura OE.x.x (modo 'norma') — arma
                # ancestros/carpetas contra la norma, como siempre.
                _registrar_ancestros_norma(partidas, tup_base, norma_index)
                if elem["codigo_reporte"] != elem["codigo_base"]:
                    _registrar_partida(partidas, elem["codigo_reporte"], elem["codigo_base"],
                                        elem["nombre_partida"], elem["unidad"])
            else:
                # Código plano, sin estructura de norma detrás (modo
                # 'manual', Fase 4 — classify.clasificar_elementos_manual)
                # — normalizar_codigo() devuelve () para algo como
                # "C075-0196" (sin puntos), _registrar_ancestros_norma
                # sería un no-op ahí (range(1,1) vacío) así que se
                # registra la partida directo, sin padre — no hay árbol
                # que armar.
                _registrar_partida(partidas, elem["codigo_reporte"], None,
                                    elem["nombre_partida"], elem["unidad"])
        else:  # sin_especialidad / fuera_de_norma
            contenedor = elem["codigo_padre"]
            _registrar_partida(partidas, contenedor, None,
                                _DESCRIPCION_CONTENEDOR.get(contenedor, contenedor), None)
            _registrar_partida(partidas, elem["codigo_reporte"], contenedor,
                                elem["nombre_partida"], elem["unidad"])

        dims = elem["dimensiones"]
        met = elem["metrados"]
        metrado_elements.append({
            "partida_code": elem["codigo_reporte"],
            "express_id": express_id,
            # length/width/height = dimensiones BRUTAS de la caja
            # envolvente (sin prioridad revit) — igual tratamiento para
            # las 3. run_length = metrado "Longitud" (met["lon"], con
            # prioridad revit>geométrico) — NO es lo mismo que length,
            # aunque el fallback geométrico de met["lon"] use el mismo
            # dims["Largo"] cuando revit no trae un valor propio.
            "length": dims.get("Largo"),
            "run_length": met["lon"],
            "width": dims.get("Ancho"),
            "height": dims.get("Alto"),
            # Solo para elementos de sección circular (tubos, ver
            # extraction.extraer_dimensiones_circulares) — null para
            # todo lo demás. width/height quedan null ahí a propósito:
            # una sección circular no tiene un ancho/alto distinto del
            # diámetro, reportarlo dos veces con nombres que no le
            # corresponden a la figura sería confuso, no más completo.
            "diameter": dims.get("Diametro"),
            "quantity": met["count"],
            "area": met["area"],
            "volume": met["vol"],
            "weight": met["weight"],
            # De cuál de los 5 valores de arriba (lon/area/vol/count/
            # weight -> run_length/area/volume/quantity/weight) salió
            # el metrado real de ESTA partida, según su unidad — ver
            # classify.resolver_origen_metrado() y
            # docs/roadmap/consolidacion-y-hardening.md punto 6.
            "origen_metrado": elem.get("origen_metrado"),
        })

    # _registrar_ancestros_norma le pone unidad a CUALQUIER ancestro que
    # sea tipo='partida' en la norma, sin saber todavía si ese código
    # terminará teniendo elementos propios o si TODO lo que cayó ahí en
    # realidad fue más profundo (un sub-nivel, ej. un elemento
    # clasificado como OE.3.4.3.3 cuando la norma solo define hasta
    # OE.3.4.3) — confirmado con datos reales: OE.3.4.3 quedaba con
    # unit='m2' y 0 elementos propios, con toda su "masa" real en su
    # hijo OE.3.4.3.3. Pasada final: cualquier partida con unidad pero
    # sin NINGÚN elemento directo (todo lo suyo se fue a un hijo) se
    # degrada a carpeta (unit=None) — no pierde información, la unidad
    # ya quedó heredada en el hijo (ver classify.py, unidad_norma se
    # hereda del ancestro cuando no hay match exacto).
    codigos_con_elementos = {e["partida_code"] for e in metrado_elements}
    for p in partidas.values():
        if p["unit"] is not None and p["code"] not in codigos_con_elementos:
            p["unit"] = None

    definitions = [{"property_set": d[0], "property_name": d[1]} for d in property_definitions]
    values = [{"property_set": v[0], "property_name": v[1], "value": v[2]} for v in property_values]
    relations = []
    for express_id, props in element_property_map.items():
        for pset, name, value in props:
            relations.append({"express_id": express_id, "property_set": pset, "property_name": name, "value": value})

    return {
        "schema_version": schema_version,
        "elements": elements,
        "properties": {"definitions": definitions, "values": values, "relations": relations},
        "partidas": _ordenar_partidas(partidas),
        "metrado_elements": metrado_elements,
    }


def normalizar_propiedades(model, schema_version):
    """Arma el resultado liviano de propiedades, conservando todos los Property Sets."""
    elements = []
    definitions = set()
    values = set()
    relations = []

    for el in model.by_type("IfcProduct"):
        if el.is_a("IfcOpeningElement") or el.is_a("IfcSpace"):
            continue

        express_id = el.id()
        elements.append({
            "express_id": express_id,
            "global_id": getattr(el, "GlobalId", None),
            "tag": extraer_element_id(el),
            "ifc_type": el.is_a(),
            "name": getattr(el, "Name", None),
            "level_name": None,
            "space_name": None,
        })

        for property_key, property_value in extraer_propiedades_single_value(el).items():
            if "::" in property_key:
                property_set, property_name = property_key.split("::", 1)
            else:
                property_set, property_name = "", property_key
            value = str(property_value)
            definitions.add((property_set, property_name))
            values.add((property_set, property_name, value))
            relations.append({
                "express_id": express_id,
                "property_set": property_set,
                "property_name": property_name,
                "value": value,
            })

    return {
        "schema_version": schema_version,
        "elements": elements,
        "properties": {
            "definitions": [
                {"property_set": prop_set, "property_name": name}
                for prop_set, name in sorted(definitions)
            ],
            "values": [
                {"property_set": prop_set, "property_name": name, "value": value}
                for prop_set, name, value in sorted(values)
            ],
            "relations": relations,
        },
        "partidas": [],
        "metrado_elements": [],
    }
