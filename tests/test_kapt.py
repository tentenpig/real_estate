import unittest

from etl import kapt

XML = """<response><header><resultCode>00</resultCode><resultMsg>NORMAL</resultMsg></header>
<body><items><item><kaptCode>A13512345</kaptCode><kaptName>은마아파트</kaptName><bjdCode>1168010600</bjdCode></item></items>
<totalCount>1</totalCount></body></response>"""
JSON = '{"response":{"header":{"resultCode":"00"},"body":{"item":{"kaptCode":"A1","kaptdaCnt":4424,"kaptDongCnt":28,' \
       '"kaptAddr":"서울특별시 강남구 대치동 316 은마아파트","doroJuso":"서울특별시 강남구 삼성로 212"}}}}'


class KaptTest(unittest.TestCase):
    def test_parse_xml_and_json(self):
        items, total = kapt.parse_items(XML)
        self.assertEqual((items[0]["kaptCode"], total), ("A13512345", 1))
        items, _ = kapt.parse_items(JSON)
        self.assertEqual(items[0]["kaptdaCnt"], "4424")

    def test_error(self):
        with self.assertRaises(kapt.KaptError):
            kapt.parse_items("<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode>"
                             "<returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>")

    def test_match(self):
        info = kapt.parse_items(JSON)[0][0]
        row = kapt.to_row("A1", {"kaptName": "은마아파트"}, info, "11680")
        idx = kapt.index({"A1": row})
        self.assertEqual(kapt.match(idx, "11680", "대치동", "316", "", "은마")["households"], "4424")
        self.assertEqual(kapt.match(idx, "11680", "대치동", "", "삼성로 212", "x")["kapt_code"], "A1")
        self.assertEqual(kapt.match(idx, "11680", "대치동", "999", "", "은마(1차)")["kapt_code"], "A1")
        self.assertIsNone(kapt.match(idx, "11680", "대치동", "999", "", "다른단지"))


if __name__ == "__main__":
    unittest.main()
