import unittest

from processing.ifc.extraction import extraer_metrados_revit_completo
from processing.ifc.normalize import normalizar, normalizar_propiedades


class FakeProperty:
    def __init__(self, name, value):
        self.Name = name
        self.NominalValue = type("WrappedValue", (), {"wrappedValue": value})()

    def is_a(self, type_name):
        return type_name == "IfcPropertySingleValue"


class FakePropertySet:
    def __init__(self, properties, name):
        self.HasProperties = properties
        self.Name = name

    def is_a(self, type_name):
        return type_name == "IfcPropertySet"


class FakeRelationship:
    def __init__(self, property_set):
        self.RelatingPropertyDefinition = property_set

    def is_a(self, type_name):
        return type_name == "IfcRelDefinesByProperties"


class FakeProduct:
    GlobalId = "wall-guid"
    Name = "Wall"
    Tag = "123456"

    def __init__(self, express_id, relations):
        self.express_id = express_id
        self.IsDefinedBy = relations

    def id(self):
        return self.express_id

    def is_a(self, type_name=None):
        if type_name in ("IfcOpeningElement", "IfcSpace"):
            return False
        return "IfcWall"


class FakeModel:
    schema = "IFC4"

    def __init__(self, products):
        self.products = products

    def by_type(self, type_name):
        if type_name != "IfcProduct":
            raise AssertionError(f"Unexpected IFC type: {type_name}")
        return self.products


class TestPropertiesOnlyNormalization(unittest.TestCase):
    def test_keeps_all_properties_with_their_property_sets(self):
        product = FakeProduct(
            42,
            [
                FakeRelationship(FakePropertySet([
                    FakeProperty("CSRT-CODIGO", "OE.1.1"),
                ], "Pset_Custom")),
                FakeRelationship(FakePropertySet([
                    FakeProperty("Area", 15),
                ], "Pset_WallCommon")),
            ],
        )

        result = normalizar_propiedades(FakeModel([product]), "IFC4")

        self.assertEqual(len(result["elements"]), 1)
        self.assertEqual(result["elements"][0]["express_id"], 42)
        self.assertEqual(result["properties"]["definitions"], [
            {"property_set": "Pset_Custom", "property_name": "CSRT-CODIGO"},
            {"property_set": "Pset_WallCommon", "property_name": "AREA"},
        ])
        self.assertEqual(result["properties"]["values"], [
            {"property_set": "Pset_Custom", "property_name": "CSRT-CODIGO", "value": "OE.1.1"},
            {"property_set": "Pset_WallCommon", "property_name": "AREA", "value": "15"},
        ])
        self.assertEqual(result["properties"]["relations"], [{
            "express_id": 42,
            "property_set": "Pset_Custom",
            "property_name": "CSRT-CODIGO",
            "value": "OE.1.1",
        }, {
            "express_id": 42,
            "property_set": "Pset_WallCommon",
            "property_name": "AREA",
            "value": "15",
        }])
        self.assertEqual(result["partidas"], [])
        self.assertEqual(result["metrado_elements"], [])

    def test_without_prefix_keeps_single_values(self):
        product = FakeProduct(
            7,
            [FakeRelationship(FakePropertySet([FakeProperty("Area", 15)], "Pset_WallCommon"))],
        )

        result = normalizar_propiedades(FakeModel([product]), "IFC4")

        self.assertEqual(result["properties"]["definitions"], [
            {"property_set": "Pset_WallCommon", "property_name": "AREA"},
        ])

    def test_same_property_name_in_different_sets_is_not_collapsed(self):
        product = FakeProduct(
            43,
            [
                FakeRelationship(FakePropertySet([FakeProperty("FireRating", "A")], "Pset_WallCommon")),
                FakeRelationship(FakePropertySet([FakeProperty("FireRating", "B")], "Pset_DoorCommon")),
            ],
        )

        result = normalizar_propiedades(FakeModel([product]), "IFC4")

        self.assertEqual(result["properties"]["definitions"], [
            {"property_set": "Pset_DoorCommon", "property_name": "FIRERATING"},
            {"property_set": "Pset_WallCommon", "property_name": "FIRERATING"},
        ])


class TestPropertyPrefixFallback(unittest.TestCase):
    def test_prefix_limits_metrado_fallback_without_filtering_catalog_properties(self):
        product = FakeProduct(
            44,
            [
                FakeRelationship(FakePropertySet([
                    FakeProperty("CSRT-CANTIDAD", 3),
                ], "Pset_Custom")),
                FakeRelationship(FakePropertySet([
                    FakeProperty("Area", 15),
                ], "Pset_WallCommon")),
            ],
        )

        result = extraer_metrados_revit_completo(product, property_prefix="CSRT-")

        self.assertEqual(result["propiedades"], {
            "Pset_Custom::CSRT-CANTIDAD": 3,
            "Pset_WallCommon::AREA": 15,
        })
        self.assertEqual(result["metrados_texto"]["count"], 3.0)
        self.assertIsNone(result["metrados_texto"]["area"])


class TestFullNormalization(unittest.TestCase):
    def test_splits_property_set_from_full_processing_keys(self):
        product = FakeProduct(45, [])
        classified_element = {
            "express_id": 45,
            "el": product,
            "tag": "123456",
            "storey": None,
            "space": None,
            "propiedades": {"Pset_WallCommon::FIRERATING": "2h"},
            "tipo": "partida",
            "codigo_base": "C-01",
            "codigo_reporte": "C-01",
            "nombre_partida": "Muro",
            "unidad": "m2",
            "dimensiones": {},
            "metrados": {
                "lon": None,
                "count": None,
                "area": None,
                "vol": None,
                "weight": None,
            },
            "origen_metrado": None,
        }

        result = normalizar([classified_element], {}, "IFC4")

        self.assertEqual(result["properties"]["definitions"], [
            {"property_set": "Pset_WallCommon", "property_name": "FIRERATING"},
        ])
        self.assertEqual(result["properties"]["relations"], [{
            "express_id": 45,
            "property_set": "Pset_WallCommon",
            "property_name": "FIRERATING",
            "value": "2h",
        }])


if __name__ == "__main__":
    unittest.main()
