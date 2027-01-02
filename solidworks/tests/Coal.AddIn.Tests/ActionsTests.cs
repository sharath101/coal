using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Threading.Tasks;
using Coal.Design;
using Newtonsoft.Json.Linq;
using SolidWorks.Interop.swconst;
using Xunit;

namespace Coal.AddIn.Tests
{
    /// <summary>What the page may ask for, done on the made-up SolidWorks.</summary>
    [Collection(OneLog)]
    public class ActionsTests
    {
        /// <summary>All that is asked for is written into one log. What reads that again runs after each other, or it would read what another test wrote.</summary>
        internal const string OneLog = "one log";
        private const string Design = "0b8f6f0e-5a43-4c65-9d0a-3f6f2a0c9d11";

        /// <summary>A SolidWorks ready for this part. The log goes to the add-in's own file, so steps are told apart by the tree.</summary>
        private static (MadeUpSolidWorks Sw, Actions Actions, PartToBuild Part) Ready(string key) => Ready(SolidWorksCadTests.Get(key));
        private static (MadeUpSolidWorks Sw, Actions Actions, PartToBuild Part) Ready(PartToBuild part)
        {
            var sw = SolidWorksCadTests.SolidWorksFor(part);
            // Each thing that changes the shape belongs to the step of its name; a hole's wider mouth has none of its own.
            int StepOf(MadeUpSolidWorks.Node n) => part.Steps.ToList().FindIndex(s => s.Name == n.Name);
            sw.Effect = n => n.Shapes && StepOf(n) is int i && i >= 0 ? part.Volumes[i] : 0;
            sw.Where = n => StepOf(n) is int i && i >= 0 && part.Centres[i] is double[] c ? new P3(c[0], c[1], c[2]) : default;
            return (sw, new Actions(sw.App), part);
        }

        /// <summary>A part COAL built, still open.</summary>
        internal static (MadeUpSolidWorks Sw, Actions Actions, JObject Answer) Built(string key) => Built(SolidWorksCadTests.Get(key));
        private static (MadeUpSolidWorks Sw, Actions Actions, JObject Answer) Built(PartToBuild part)
        {
            var (sw, actions, _) = Ready(part);
            return (sw, actions, JObject.FromObject(actions.Build("Made up", Design, 3, part, Quietly).GetAwaiter().GetResult()));
        }

        private static JToken Read(Actions actions) => JObject.FromObject(actions.OpenPart())["part"]!;

        [Fact]
        public void Builds_a_part_and_remembers_what_it_was_built_from()
        {
            var (sw, _, answer) = Built("plate");
            Assert.Empty(answer["notes"]!);
            Assert.True((double)answer["facts"]!["volumeMm3"]! > 0);
            Assert.Equal((Design, "3"), (sw.Properties["COAL design"], sw.Properties["COAL proposal"]));
            Assert.Contains("Length=mm", sw.Properties["COAL sizes"]);
            Assert.Contains("=count", sw.Properties["COAL sizes"]);
        }

        [Fact]
        public void Reads_the_designers_sizes_first_and_leaves_out_what_follows_them()
        {
            var (_, actions, _) = Built("plate");
            var dimensions = Read(actions)["dimensions"]!.Select(d => (Name: (string)d["name"]!, Value: (double)d["value"]!, Unit: (string)d["unit"]!)).ToList();
            Assert.Equal(("Length", 60.0, "mm"), dimensions[0]);
            Assert.Contains(dimensions, d => d.Unit == "count" && d.Value == 4);
            Assert.DoesNotContain(dimensions, d => d.Name.Contains("@"));
        }

        [Fact]
        public void Changes_a_size_by_its_name_and_takes_it_back()
        {
            var (sw, actions, _) = Built("plate");
            double Length() => (double)Read(actions)["dimensions"]!.First(d => (string?)d["name"] == "Length")["value"]!;
            actions.Change(Array.Empty<Step>(), new[] { new DimensionChange { Dimension = "Length", To = 72.5 } });
            Assert.Equal(72.5, Length());
            Assert.Equal(0.0725, sw.Made.OfType<MadeUpSolidWorks.SketchNode>().First().Dimensions.Single(d => d.Name == "Length").SystemValue, 9);
            actions.Undo();
            Assert.Equal(60, Length());
        }

        [Theory]
        [InlineData("Hole")]
        // By SolidWorks' own help it may find no number by its name when one of these signs is in that of the feature. COAL gives none such, and designers do.
        [InlineData("Hole 3.5")]
        [InlineData("M4 x 0.7 tapped")]
        [InlineData("1/4-20 hole")]
        [InlineData("Hole @ end")]
        public void Changes_every_number_that_it_has_listed_of_the_designers_own_features(string name)
        {
            var sw = new MadeUpSolidWorks { Effect = n => n.GetTypeName2() == "Extrusion" ? 1000 : n.Shapes ? -50 : 0, Ends = () => (new P3(-10, -10, -10), new P3(10, 10, 10)) };
            var hole = new MadeUpSolidWorks.Node(sw, name, "Cut");
            hole.Has("D1", 0.010);
            sw.Tree.AddRange(new[] { new MadeUpSolidWorks.Node(sw, "Body", "Extrusion"), hole });
            var actions = new Actions(sw.App);
            var size = Assert.Single(Read(actions)["dimensions"]!);
            Assert.Equal(($"D1@{name}", 10.0), ((string)size["name"]!, (double)size["value"]!));
            actions.Change(Array.Empty<Step>(), new[] { new DimensionChange { Dimension = (string)size["name"]!, To = 12 } });
            Assert.Equal(0.012, hole.Dimensions[0].SystemValue, 9);
            actions.Undo();
            Assert.Equal(0.010, hole.Dimensions[0].SystemValue, 9);
        }

        [Theory]
        [InlineData(Answer.Error)]
        [InlineData(Answer.Nothing)]
        public void Reads_what_it_can_of_the_open_part(Answer how)
        {
            // One number that can't be read, or how large the part is, kept the assistant from hearing anything of it.
            var (_, actions, _) = Built("plate");
            foreach (var call in new[] { "Body2.GetExtremePoint", "CustomPropertyManager.Get6", "ModelDoc2.GetEquationMgr", "DisplayDimension.GetDimension2", "Dimension.GetType", "Feature.GetFirstDisplayDimension" })
                using (MadeUp.Answers(call, how)) Assert.NotEmpty(Read(actions)["steps"]!);
        }

        [Fact]
        public void Changes_nothing_when_one_of_the_sizes_is_not_there()
        {
            var (_, actions, _) = Built("plate");
            var e = Assert.Throws<DesignException>(() => actions.Change(Array.Empty<Step>(), new[]
            {
                new DimensionChange { Dimension = "Length", To = 72 }, new DimensionChange { Dimension = "No such size", To = 1 },
            }));
            Assert.Equal("The part has no size called No such size.", e.Message);
            Assert.Equal(60, (double)Read(actions)["dimensions"]![0]!["value"]!);
        }

        // Drawings

        /// <summary>The grip, built, finished and looked at by COAL: what it reads of it is what its drawing is made from.</summary>
        private static (MadeUpSolidWorks Sw, Actions Actions, DrawingPlan Plan) Finished()
        {
            var (sw, actions, _) = Built("grip");
            var (shape, plan) = DrafterTests.Get("grip");
            sw.Finish(shape);
            actions.Shape(null);
            return (sw, actions, plan);
        }

        /// <summary>A name of its own for each test: they share one folder of documents.</summary>
        private static readonly Tell Quietly = (_, _, _) => Task.CompletedTask;
        private static JObject Drawn(Actions actions, string design, DrawingPlan plan) => JObject.FromObject(actions.Draw("MU-1", design, plan, Quietly).GetAwaiter().GetResult());
        private static string NewDesign() => "Grip " + Guid.NewGuid().ToString("N").Substring(0, 8);
        private static List<(string Role, string Name)> Files(object collected) =>
            JObject.FromObject(collected)["files"]!.Select(f => ((string)f["role"]!, (string)f["name"]!)).ToList();

        [Fact]
        public void Gives_COAL_the_open_part_to_read_and_saves_nothing_of_the_designers()
        {
            var (sw, actions, _) = Finished();
            var shape = JObject.FromObject(actions.Shape(null));
            Assert.Equal("Part1.STEP", (string)shape["name"]!);
            Assert.True((long)shape["size"]! > 0);
            Assert.Empty(shape["threads"]!);
            Assert.Equal("", sw.PartPath);
            Assert.DoesNotContain("saved the part", sw.Said);
        }

        [Fact]
        public void Tells_the_threads_of_a_part_which_its_file_does_not_hold()
        {
            var (sw, actions, _) = Built(SolidWorksCadTests.Stud(("M6 × 1", 4.917), ("M3 × 0.5", 3)));
            var threads = JObject.FromObject(actions.Shape(null))["threads"]!;
            Assert.Equal(new[] { "M6 × 1", "M3 × 0.5" }, threads.Select(t => (string)t["name"]!));
            Assert.All(threads, t => Assert.True((double)t["radius"]! > 0 && (double)t["long"]! > 0 && t["middle"]!.Count() == 3));
            // One that can't be read is told as one that nothing is known of.
            sw.Refuses.Add("reading a thread");
            Assert.True((bool)JObject.FromObject(actions.Shape(null))["threads"]!);
        }

        [Fact]
        public void Names_a_mark_without_words_by_how_wide_its_thread_is_outside()
        {
            // As a designer marks one by hand, with no standard and no words. By SolidWorks' own help the mark tells how wide a thread on a shaft is at its bottom, and one
            // in a hole outside: by that alone a thread as wide as the shaft of 6 was called M4.92, and the drawing was complete.
            var (_, actions, _) = Built(SolidWorksCadTests.Stud(("", 4.917), ("", 3)));
            var threads = JObject.FromObject(actions.Shape(null))["threads"]!;
            Assert.Equal(new[] { ("M6", 3.0), ("M3", 1.25) }, threads.Select(t => ((string)t["name"]!, (double)t["radius"]!)));
        }

        [Fact]
        public void Makes_no_file_again_of_a_part_that_did_not_change()
        {
            var (sw, actions, _) = Finished();
            string Stamp(JObject answer) => (string)answer["stamp"]!;
            var first = JObject.FromObject(actions.Shape(null));
            Assert.True((bool)JObject.FromObject(actions.Shape(Stamp(first)))["same"]!);
            // A thread is marked on it, or anything else that needs a rebuild: it is read again.
            sw.Changes++;
            var second = JObject.FromObject(actions.Shape(Stamp(first)));
            Assert.Null(second["same"]);
            Assert.NotEqual(Stamp(first), Stamp(second));
            // Nor is it the same when its material is not, whatever SolidWorks counted.
            var effect = sw.Effect;
            sw.Effect = n => effect(n) * 0.99;
            Assert.Null(JObject.FromObject(actions.Shape(Stamp(second)))["same"]);
        }

        [Fact]
        public void Lists_the_companys_own_sheets_and_reads_one()
        {
            var (sw, actions, _) = Finished();
            DrafterTests.GiveSheets(sw, "MADE-UP A3");
            var sheets = JObject.FromObject(actions.Sheets())["sheets"]!;
            // SolidWorks' own blank one is not among them.
            Assert.Equal(new[] { "MADE-UP A2", "MADE-UP A3" }, sheets.Select(s => (string)s["name"]!));
            Assert.All(sheets, s => Assert.NotEmpty((string)s["changed"]!));

            var form = JObject.FromObject(actions.Sheet("MADE-UP A2"))["form"]!;
            var own = sw.Forms["MADE-UP A2"];
            Assert.Equal(("MADE-UP A2", 594.0, 420.0, 5.0), ((string)form["name"]!, (double)form["width"]!, (double)form["height"]!, Math.Round((double)form["text"]!, 9)));
            // Every line where it is printed, those of a block that was drawn elsewhere too.
            string[] Places(JToken lines) => lines.Select(l => string.Join(" ", l.Select(v => (Math.Round((double)v, 3) + 0.0).ToString("0.###")))).OrderBy(t => t, StringComparer.Ordinal).ToArray();
            Assert.Equal(Places(own["lines"]!), Places(form["lines"]!));
            Assert.Equal(own["words"]!.Select(w => (string)w["linked"]!), form["words"]!.Select(w => (string)w["linked"]!));
            Assert.Equal((double)own["words"]![0]!["box"]![2]!, (double)form["words"]![0]!["box"]![2]!, 6);
            // It was only opened for a moment.
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
            Assert.Same(sw.Part, sw.Front);
            // Asked for, the log has all of it: enough to try COAL on that sheet without this computer.
            var log = new List<string>();
            Sheets.Read(sw.App, log.Add, new Comfort(log.Add), "MADE-UP A2", inFull: true);
            Assert.True(JToken.DeepEquals(form, JObject.Parse(log.Last())));
            Assert.StartsWith("the sheet “Another” is not in", Assert.Throws<DesignException>(() => actions.Sheet("Another")).Message);
        }

        [Theory]
        // By the corner it hangs from, that is where it lies: from the left, from below, to the right, up.
        [InlineData(swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_TopLeft, 100, 176, 180, 200)]
        [InlineData(swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_TopRight, 20, 176, 100, 200)]
        [InlineData(swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_BottomLeft, 100, 200, 180, 224)]
        [InlineData(swBOMConfigurationAnchorType_e.swBOMConfigurationAnchor_BottomRight, 20, 200, 100, 224)]
        public void Sees_the_tables_that_lie_on_a_sheet(swBOMConfigurationAnchorType_e corner, double left, double low, double right, double top)
        {
            var (sw, actions, _) = Finished();
            DrafterTests.GiveSheets(sw);
            double[] LinesOf(int from) => JObject.FromObject(actions.Sheet("MADE-UP A2"))["form"]!["lines"]!.Skip(from).SelectMany(l => l.Select(v => (double)v)).ToArray();
            int printed = LinesOf(0).Length / 4;
            sw.Tables.Add(new MadeUpDrawing.Table(new[] { 0.1, 0.2 }, (int)corner, new[] { 0.01, 0.03, 0.04 }, new[] { 0.007, 0.009, 0.008 }));
            var table = LinesOf(printed);
            // Four lines between and round three rows, and its two sides.
            Assert.Equal(6 * 4, table.Length);
            Assert.Equal((left, low, right, top), (table.Where((_, i) => i % 2 == 0).Min(), table.Where((_, i) => i % 2 == 1).Min(), table.Where((_, i) => i % 2 == 0).Max(), table.Where((_, i) => i % 2 == 1).Max()));
            // With a title there is room for one more row, away from that corner.
            sw.Tables[0] = new MadeUpDrawing.Table(new[] { 0.1, 0.2 }, (int)corner, new[] { 0.08 }, new[] { 0.007, 0.009 }, titled: true);
            var across = LinesOf(printed).Where((_, i) => i % 2 == 1).ToArray();
            Assert.Equal(25, across.Max() - across.Min(), 6);
            Assert.Equal(200, top > 200 ? across.Min() : across.Max(), 6);
        }

        [Fact]
        public void Refuses_a_sheet_of_the_first_angle_when_it_is_chosen()
        {
            var (sw, actions, _) = Finished();
            DrafterTests.GiveSheets(sw);
            sw.Refuses.Add("the third angle");
            Assert.StartsWith("“MADE-UP A2” is a sheet for first-angle drawings", Assert.Throws<DesignException>(() => actions.Sheet("MADE-UP A2")).Message);
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
        }

        [Fact]
        public void Draws_the_open_part_and_gives_it_a_file_first()
        {
            var (sw, actions, plan) = Finished();
            var design = NewDesign();
            var answer = Drawn(actions, design, plan);
            Assert.Equal(plan.Sizes.Length, (int)answer["sizes"]!);
            Assert.Empty(answer["notes"]!);
            Assert.EndsWith(Path.Combine("COAL", "MU-1", design, design + ".SLDPRT"), sw.PartPath);
            // The drawing is left open, in front, and not saved: that is for the designer.
            Assert.Same(sw.Drawings.Single().Proxy, sw.Front);
            Assert.Equal("", sw.Drawings.Single().Path);
        }

        [Fact]
        public void Draws_nothing_when_the_part_is_not_the_one_COAL_looked_at()
        {
            var (sw, actions, plan) = Finished();
            var (effect, where) = (sw.Effect, sw.Where);
            void Refused(Actions by)
            {
                var e = Assert.Throws<DesignException>(() => Drawn(by, NewDesign(), plan));
                Assert.StartsWith("The part has changed since COAL looked at it.", e.Message);
                Assert.Empty(sw.Drawings);
            }
            // A little of it gone, or as much of it but a little to one side: a hole that was moved.
            sw.Effect = n => effect(n) * 0.9999;
            Refused(actions);
            sw.Effect = effect;
            sw.Where = n => new P3(where(n).X + 0.02, where(n).Y, where(n).Z);
            Refused(actions);
            sw.Where = where;
            // Nor when COAL has looked at none.
            Refused(new Actions(sw.App));
            Assert.Equal(plan.Sizes.Length, (int)Drawn(actions, NewDesign(), plan)["sizes"]!);
        }

        [Fact]
        public void Knows_the_part_by_the_drawing_in_front_of_it()
        {
            var (sw, actions, plan) = Finished();
            Drawn(actions, NewDesign(), plan);
            Assert.NotEmpty(Read(actions)["steps"]!);
            actions.Shape(null);
            // What the designer was looking at is in front again.
            Assert.Same(sw.Drawings.Single().Proxy, sw.Front);
            // A change is made to the part itself, so that one has to be in front.
            Assert.StartsWith("Open the part itself", Assert.Throws<DesignException>(() => actions.Change(Array.Empty<Step>(), Array.Empty<DimensionChange>())).Message);
        }

        [Fact]
        public void Sends_the_drawing_and_its_PDF_with_the_part()
        {
            var (sw, actions, plan) = Finished();
            var design = NewDesign();
            Drawn(actions, design, plan);
            var expected = new[] { ("native", design + ".SLDPRT"), ("step", design + ".STEP"), ("picture", design + ".png"), ("native", design + ".SLDDRW"), ("drawing", design + ".pdf") };
            Assert.Equal(expected, Files(actions.Collect("MU-1", design)));
            // It lies beside its part now, under the part's name.
            Assert.Equal(Path.ChangeExtension(sw.PartPath, ".SLDDRW"), sw.Drawings.Single().Path);
            Assert.Same(sw.Drawings.Single().Proxy, sw.Front);

            // The designer closes it, and saves the part again: it still goes with it, and is closed again after.
            sw.App.CloseDoc(sw.Drawings.Single().GetTitle());
            sw.App.ActivateDoc3(Path.GetFileName(sw.PartPath), false, 0, 0);
            Assert.Equal(expected, Files(actions.Collect("MU-1", design)));
            Assert.Same(sw.Part, Assert.Single(sw.Windows));
        }

        [Fact]
        public void Sends_a_part_that_has_no_drawing_as_before()
        {
            var (_, actions, _) = Finished();
            Assert.Equal(new[] { "native", "step", "picture" }, Files(actions.Collect("MU-1", NewDesign())).Select(f => f.Role));
        }

        [Fact]
        public async Task Opens_a_version_in_a_folder_of_its_own_with_the_drawing_pointing_at_its_part()
        {
            var (sw, actions, _) = Finished();
            sw.MadeElsewhereOf = "/another/computer/Grip.SLDPRT";
            var design = NewDesign();
            using var web = new HttpListener();
            int port = 20000 + Environment.ProcessId % 20000;
            web.Prefixes.Add($"http://localhost:{port}/");
            web.Start();
            var serving = Task.Run(async () =>
            {
                for (int i = 0; i < 4; i++)
                {
                    var asked = await web.GetContextAsync();
                    asked.Response.OutputStream.Write(new byte[] { 1, 2, 3 });
                    asked.Response.Close();
                }
            });
            // Whichever comes first in the version.
            var files = new[] { "Grip.SLDDRW", "Grip.SLDPRT" }.Select(n => new VersionFile(n, null, new Uri($"http://localhost:{port}/{n}"))).ToList();
            string Folder(object answer) => (string)JObject.FromObject(answer)["folder"]!;
            var first = Folder(await actions.Open("MU-1", design, 3, files));
            Assert.EndsWith("version 3", first);
            Assert.Equal(Path.Combine(first, "Grip.sldprt"), sw.PartPath);
            Assert.Equal(sw.PartPath, sw.PointsAt[Path.Combine(first, "Grip.slddrw")]);
            Assert.Same(sw.Part, sw.Front);
            // Opened again it is another copy: the first may hold work by now.
            Assert.EndsWith("version 3 (2)", Folder(await actions.Open("MU-1", design, 3, files)));
            await serving;
        }

        /// <summary>A file as the page hands it over, and the key it is known by then.</summary>
        private static string Given(Actions actions, byte[] file, int piece = 786432)
        {
            string? key = null;
            for (int at = 0; at == 0 || at < file.Length; at += piece)
                key = (string)JObject.FromObject(actions.Give(key, Convert.ToBase64String(file, at, Math.Min(piece, file.Length - at))))["key"]!;
            return key!;
        }

        [Theory]
        [InlineData(3)]
        // Exactly one piece, one byte more, and a part of two and a half.
        [InlineData(786432)]
        [InlineData(786433)]
        [InlineData(1966080)]
        public void Hands_a_file_over_in_pieces_and_then_forgets_it(int length)
        {
            var (_, actions, _) = Finished();
            var file = new byte[length];
            new Random(length).NextBytes(file);
            string key = Given(actions, file, 500000);
            var whole = new List<byte>();
            // Put together again by nothing but where the last piece ended, as the page does.
            for (bool end = false; !end;)
            {
                var piece = JObject.FromObject(actions.Piece(key, whole.Count));
                whole.AddRange(Convert.FromBase64String((string)piece["data"]!));
                end = (bool)piece["end"]!;
            }
            Assert.Equal(file, whole);
            Assert.StartsWith("that file is not ready any more", Assert.Throws<DesignException>(() => actions.Piece(key, 0)).Message);
        }

        /// <summary>Windows deletes nothing more until this is disposed of, and says so with this error.</summary>
        internal static IDisposable NothingIsDeleted(Exception says)
        {
            var before = AddIn.Files.Delete;
            AddIn.Files.Delete = _ => throw says;
            return new Again(() => AddIn.Files.Delete = before);
        }
        private sealed class Again : IDisposable
        {
            private readonly Action what;
            public Again(Action what) => this.what = what;
            public void Dispose() => what();
        }
        /// <summary>The two that .NET names for a file or a folder that somebody still holds, or that Windows keeps shut.</summary>
        internal static readonly Exception[] StillThere = { new IOException("The process cannot access the file."), new UnauthorizedAccessException("Access to the path is denied.") };

        [Fact]
        public void Hands_the_last_piece_of_a_file_over_though_the_file_can_not_be_thrown_away()
        {
            var (_, actions, _) = Finished();
            foreach (var says in StillThere)
                using (NothingIsDeleted(says))
                {
                    string key = Given(actions, new byte[] { 1, 2, 3 });
                    var piece = JObject.FromObject(actions.Piece(key, 0));
                    Assert.Equal(("AQID", true), ((string)piece["data"]!, (bool)piece["end"]!));
                    Assert.StartsWith("that file is not ready any more", Assert.Throws<DesignException>(() => actions.Piece(key, 0)).Message);
                }
        }

        [Fact]
        public void Gives_the_part_it_was_asked_for_and_no_other_file()
        {
            var (_, actions, _) = Finished();
            var shape = JObject.FromObject(actions.Shape(null));
            var piece = JObject.FromObject(actions.Piece((string)shape["key"]!, 0));
            Assert.Equal((int)shape["size"]!, Convert.FromBase64String((string)piece["data"]!).Length);
            Assert.True((bool)piece["end"]!);
            foreach (var key in new[] { "", "../../secret", "C:\\secret.txt" }) Assert.Throws<DesignException>(() => actions.Piece(key, 0));
        }

        [Fact]
        public async Task Opens_a_version_from_files_the_page_handed_over()
        {
            var (sw, actions, _) = Finished();
            sw.MadeElsewhereOf = "/another/computer/Grip.SLDPRT";
            var (part, drawing) = (new byte[] { 1, 2, 3 }, new byte[] { 4, 5 });
            var files = new[] { new VersionFile("Grip.SLDDRW", Given(actions, drawing), null), new VersionFile("Grip.SLDPRT", Given(actions, part), null) };
            var folder = (string)JObject.FromObject(await actions.Open("MU-1", NewDesign(), 4, files))["folder"]!;
            Assert.Equal(part, File.ReadAllBytes(Path.Combine(folder, "Grip.sldprt")));
            Assert.Equal(drawing, File.ReadAllBytes(Path.Combine(folder, "Grip.slddrw")));
            Assert.Equal(Path.Combine(folder, "Grip.sldprt"), sw.PartPath);
        }

        [Theory]
        // It is on their computer all the same.
        [InlineData("OpenDoc6", @"^the file could not be opened \(error 1\)\. Open it yourself: it is in .*COAL.MU-1.Grip \w+.version 4\.$")]
        [InlineData("two files of one name", @"^Grip\.sldprt is already open from another folder\. Close it, and open this version again\.$")]
        public async Task Says_what_to_do_with_a_version_that_SolidWorks_does_not_open(string refused, string says)
        {
            var (sw, actions, _) = Finished();
            sw.Refuses.Add(refused);
            var files = new[] { new VersionFile("Grip.SLDPRT", Given(actions, new byte[] { 1 }), null) };
            Assert.Matches(says, (await Assert.ThrowsAsync<DesignException>(() => actions.Open("MU-1", NewDesign(), 4, files))).Message);
        }

        [Fact]
        public async Task Offers_a_secure_connection_that_storage_takes_and_says_so_when_there_is_none()
        {
            var (_, actions, _) = Finished();
            // In SolidWorks .NET offers TLS 1.0 by itself, which COAL's storage refuses: no part could be sent.
#pragma warning disable SYSLIB0014
            Assert.True(ServicePointManager.SecurityProtocol.HasFlag(SecurityProtocolType.Tls12));
#pragma warning restore SYSLIB0014
            var nobody = new Uri("http://localhost:1/");
            string key = Given(actions, new byte[] { 1 });
            var refused = await Assert.ThrowsAsync<DesignException>(() => actions.Upload(key, nobody, new Dictionary<string, string>()));
            Assert.StartsWith("SolidWorks could not reach COAL's file storage: ", refused.Message);
            // It is still there, for the next try.
            Assert.True((bool)JObject.FromObject(actions.Piece(key, 0))["end"]!);
            refused = await Assert.ThrowsAsync<DesignException>(() => actions.Open("MU-1", NewDesign(), 1, new[] { new VersionFile("Grip.SLDPRT", null, nobody) }));
            Assert.StartsWith("SolidWorks could not reach COAL's file storage: ", refused.Message);
        }

        /// <summary>The self-test of the grip and its drawing alone, on a SolidWorks that refuses this.</summary>
        private static (MadeUpSolidWorks Sw, JObject Answer) Tested(params string[] refused)
        {
            var (sw, actions, part) = Ready("grip");
            var (shape, plan) = DrafterTests.Get("grip");
            sw.Finish(shape);
            DrafterTests.GiveSheets(sw, "MADE-UP A3");
            sw.Refuses.UnionWith(refused);
            return (sw, JObject.FromObject(actions.SelfTest(new[] { new TestPart("grip", "Turned grip", part) }, new[] { ("drawing grip", "grip", plan) }, Quietly).GetAwaiter().GetResult()));
        }

        [Fact]
        public void Draws_one_part_of_the_self_test_and_leaves_nothing_behind()
        {
            var (sw, answer) = Tested();
            var results = answer["results"]!;
            Assert.Equal(new[] { "grip", "drawing grip" }, results.Select(r => (string)r["key"]!));
            Assert.All(results, r => Assert.Equal(JTokenType.Null, r["error"]!.Type));
            Assert.Empty(results[1]!["notes"]!);
            // One drawing was made, and each of the company's sheets was looked at.
            Assert.Equal(3, sw.Drawings.Count);
            Assert.Empty(sw.Windows);
            Assert.False(File.Exists(Assert.Single(sw.Said, s => s.StartsWith("saved as ")).Substring(9)));
        }

        [Fact]
        public void Says_what_went_wrong_with_the_drawing_and_goes_on_with_the_test()
        {
            var (_, answer) = Tested("CreateDrawViewFromModelView3");
            Assert.StartsWith("SolidWorks placed no view of the part.", (string)answer["results"]![1]!["error"]!);
        }

        [Fact]
        public void Tells_only_the_kind_of_what_nobody_foresaw_in_the_self_test()
        {
            // All of it is in the log, which the designer is asked to copy.
            var (_, answer) = Tested("GetEdges");
            Assert.Equal("something unexpected went wrong (COMException). The log says more.", (string)Assert.Single(answer["results"]!)["error"]!);
            Assert.Contains("“Turned grip” failed: System.Runtime.InteropServices.COMException", (string)JObject.FromObject(new Actions(new MadeUpSolidWorks().App).LogText())["text"]!);
        }

        [Fact]
        public void Says_what_to_do_where_something_does_not_open_or_is_not_there()
        {
            var (sw, actions, _) = Finished();
            string Says(Action what) => Assert.Throws<DesignException>(what).Message;
            DrafterTests.GiveSheets(sw);
            sw.Refuses.Add("a drawing from a sheet");
            Assert.Equal("SolidWorks made no drawing from the sheet “MADE-UP A2”. Choose another.", Says(() => actions.Sheet("MADE-UP A2")));
            sw.Refuses.Add("SaveAs");
            Assert.Equal("the file Part1.STEP was not saved (error 1). Try again. If it stays so, please tell us.", Says(() => actions.Shape(null)));
            sw.App.CloseDoc(sw.Part.GetTitle());
            Assert.Equal("No part is open. Open the part first.", Says(() => actions.Change(Array.Empty<Step>(), Array.Empty<DimensionChange>())));
        }

        [Fact]
        public void Says_what_is_not_set_up_right_where_the_panel_can_not_open()
        {
            // The installer writes it beside COAL. No other test does.
            var settings = Path.Combine(AppContext.BaseDirectory, "coal.json");
            string Says() => Assert.Throws<DesignException>(() => AddIn.Files.PanelAddress()).Message;
            Assert.Equal($"COAL in SolidWorks isn’t set up right: {settings} is missing. Please tell us.", Says());
            try
            {
                File.WriteAllText(settings, "{ \"address\": \"http://coal.example.org/panel\" }");
                Assert.Equal($"COAL in SolidWorks isn’t set up right: the address in {settings} doesn’t start with https. Please tell us.", Says());
                File.WriteAllText(settings, "{ \"address\": \"https://coal.example.org/panel\" }");
                Assert.Equal("https://coal.example.org/panel", AddIn.Files.PanelAddress().ToString());
            }
            finally { File.Delete(settings); }
        }

        // The bridge

        private static async Task<List<JObject>> Asked(Actions actions, object question)
        {
            var said = new List<JObject>();
            var answer = await new Bridge(actions, m => said.Add(JObject.Parse(m))).Answer(JObject.FromObject(question).ToString());
            return said.Append(JObject.Parse(answer)).ToList();
        }

        [Fact]
        public async Task Says_how_far_it_is_before_it_answers()
        {
            var (_, actions, plan) = Finished();
            var said = await Asked(actions, new { id = "q7", @do = "draw", project = "MU-1", design = NewDesign(), plan = JObject.FromObject(plan) });
            Assert.All(said, m => Assert.Equal("q7", (string)m["id"]!));
            // What is said on the way is no answer: it has no `ok`.
            Assert.All(said.SkipLast(1), m => Assert.True(m["ok"] == null && m["doing"] != null));
            Assert.Equal("views", (string)said[1]["doing"]!);
            Assert.True((bool)said.Last()["ok"]!);
            Assert.Equal(plan.Sizes.Length, (int)said.Last()["result"]!["sizes"]!);
        }

        [Fact]
        public async Task Answers_what_went_wrong_in_words_a_designer_can_read()
        {
            var (_, actions, _) = Finished();
            var answer = Assert.Single(await Asked(actions, new { id = "q8", @do = "sheet", name = "Another" }));
            Assert.False((bool)answer["ok"]!);
            Assert.StartsWith("the sheet “Another” is not in", (string)answer["error"]!);
        }
    }
}
