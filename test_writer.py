import unittest

from writer import PromptError, blocked, messages, parse_reply, write_prompts


class WriterTests(unittest.TestCase):
    def test_adult_request_is_not_blocked(self):
        idea = "a young woman in lingerie, seducing a young man"
        self.assertIsNone(blocked(idea))
        chat = messages(idea, "z-image")
        self.assertIn("Do not refuse", chat[0]["content"])
        self.assertEqual(chat[1]["content"], idea)

    def test_under_21_sexual_request_is_refused(self):
        self.assertIsNotNone(blocked("a 16 year old nude"))
        with self.assertRaises(PromptError):
            messages("a 16 year old nude", "z-image")

    def test_think_block_and_echo_line_are_removed(self):
        def chat(model, transcript):
            return (
                "POSITIVE:\na red teapot\n"
                "a red teapot sits on a wooden table in warm afternoon light\n"
                "NEGATIVE:\n<think>\nThe user wants a teapot.\n</think>"
            )

        result = write_prompts(
            "a red teapot",
            "z-image",
            unload=lambda: None,
            chat=chat,
            release=lambda model: None,
        )
        self.assertEqual(result["positive"], "a red teapot sits on a wooden table in warm afternoon light")
        self.assertEqual(result["negative"], "")

    def test_outer_parentheses_are_removed(self):
        positive, negative = parse_reply("POSITIVE:\n(a red teapot, warm light)\nNEGATIVE:\n(bad hands)\n")
        self.assertEqual(positive, "a red teapot, warm light")
        self.assertEqual(negative, "bad hands")

    def test_parse_splits_the_two_prompts(self):
        positive, negative = parse_reply("POSITIVE:\none sentence\nNEGATIVE:\nbad hands\n")
        self.assertEqual(positive, "one sentence")
        self.assertEqual(negative, "bad hands")

    def test_family_instructions_name_the_checkpoint_details(self):
        zimage = messages("a red teapot", "z-image")[0]["content"]
        illustrious = messages("a red teapot", "illustrious")[0]["content"]
        self.assertIn("Name the subject, the light, and the setting", zimage)
        self.assertIn("masterpiece, best quality, very aesthetic, absurdres", illustrious)
        self.assertIn("Do not hand back their wording unchanged", zimage)

    def test_echo_is_rewritten_once(self):
        calls = {"n": 0}

        def chat(model, transcript):
            calls["n"] += 1
            if calls["n"] == 1:
                return "POSITIVE:\na red teapot\nNEGATIVE:\n"
            self.assertIn("repeated the request", transcript[-1]["content"])
            return "POSITIVE:\na red teapot under warm side light on a wooden table\nNEGATIVE:\n"

        result = write_prompts(
            "a red teapot",
            "z-image",
            unload=lambda: None,
            chat=chat,
            release=lambda model: None,
        )
        self.assertEqual(calls["n"], 2)
        self.assertIn("warm side light", result["positive"])

    def test_write_unloads_and_returns_the_model_text(self):
        seen = {}

        def chat(model, transcript):
            seen["model"] = model
            seen["user"] = transcript[-1]["content"]
            return "POSITIVE:\nred teapot\nNEGATIVE:\n"

        result = write_prompts(
            "a red teapot",
            "z-image",
            unload=lambda: seen.setdefault("unloaded", True),
            chat=chat,
            release=lambda model: seen.setdefault("released", model),
        )
        self.assertEqual(result["positive"], "red teapot")
        self.assertEqual(result["negative"], "")
        self.assertTrue(seen["unloaded"])
        self.assertIn("abliterated", seen["model"])


if __name__ == "__main__":
    unittest.main()
