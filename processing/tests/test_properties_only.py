import unittest

from processing.ifc.normalize import normalizar_propiedades


class FakeProperty:
    def __init__(self, name, value):
        self.Name = name
        self.NominalValue = type("WrappedValue", (), {"wrappedValue": value})()

    def is_a(self, type_name):
        return type_name == "IfcPropertySingleValue"


class FakePropertySet:
    def __init__(self, properties):
        self.HasProperties = properties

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
    def test_extracts_only_prefixed_single_values_and_keeps_element_relation(self):
        product = FakeProduct(
            42,
            [FakeRelationship(FakePropertySet([
                FakeProperty("CSRT-CODIGO", "OE.1.1"),
                FakeProperty("Area", 15),
            ]))],
        )

        result = normalizar_propiedades(FakeModel([product]), "IFC4", "CSRT-")

        self.assertEqual(len(result["elements"]), 1)
        self.assertEqual(result["elements"][0]["express_id"], 42)
        self.assertEqual(result["properties"]["definitions"], [
            {"property_set": "", "property_name": "CSRT-CODIGO"},
        ])
        self.assertEqual(result["properties"]["values"], [
            {"property_set": "", "property_name": "CSRT-CODIGO", "value": "OE.1.1"},
        ])
        self.assertEqual(result["properties"]["relations"], [{
            "express_id": 42,
            "property_set": "",
            "property_name": "CSRT-CODIGO",
            "value": "OE.1.1",
        }])
        self.assertEqual(result["partidas"], [])
        self.assertEqual(result["metrado_elements"], [])

    def test_without_prefix_keeps_single_values(self):
        product = FakeProduct(
            7,
            [FakeRelationship(FakePropertySet([FakeProperty("Area", 15)]))],
        )

        result = normalizar_propiedades(FakeModel([product]), "IFC4")

        self.assertEqual(result["properties"]["definitions"], [
            {"property_set": "", "property_name": "AREA"},
        ])


if __name__ == "__main__":
    unittest.main()
